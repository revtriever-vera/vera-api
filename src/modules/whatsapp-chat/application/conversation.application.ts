import { Injectable } from '@nestjs/common';
import type { InboundMessage, WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import { WhatsAppChannelService } from '../../whatsapp/services/whatsapp-channel.service';
import type { ResolvedSender } from '../../whatsapp-link/services/link-resolver.service';
import { LinkResolverService } from '../../whatsapp-link/services/link-resolver.service';
import { ChatAudioListener, Heard } from '../services/chat-audio.listener';
import { ChatContextRunner } from '../services/chat-context.runner';
import { ChatConversation } from '../services/chat-conversation.service';
import { ChatIntakeService } from '../services/chat-intake.service';
import { ChatReplier } from '../services/chat-replier.service';
import { ChatTelemetry } from '../services/chat-telemetry.service';
import { TranscriptionRequestedPayload } from '../validation/whatsapp-chat-jobs.schemas';

@Injectable()
export class ConversationApplication {
    public constructor(
        private readonly intake: ChatIntakeService,
        private readonly runner: ChatContextRunner,
        private readonly conversation: ChatConversation,
        private readonly resolver: LinkResolverService,
        private readonly channels: WhatsAppChannelService,
        private readonly listener: ChatAudioListener,
        private readonly replier: ChatReplier,
        private readonly telemetry: ChatTelemetry
    ) {}

    public async handle(message: InboundMessage, channel: WhatsAppChannel): Promise<void> {
        const sender: ResolvedSender | null = await this.intake.admit(message, channel);
        if (sender === null) {
            return;
        }
        try {
            await this.runner.as(sender, async () => this.conversation.serve({ sender, message, channel }));
        } catch (error: unknown) {
            await this.intake.release(sender, message.wamid, channel);
            throw error;
        }
    }

    public async hear(request: TranscriptionRequestedPayload): Promise<void> {
        const sender: ResolvedSender | null = await this.resolver.liveById(request.linkId);
        const channel: WhatsAppChannel | null = sender === null ? null : await this.channels.byKey(request.channelKey);
        if (sender === null || channel === null) {
            return;
        }
        await this.runner.as(sender, async () => this.listen(sender, channel, request));
    }

    private async listen(sender: ResolvedSender, channel: WhatsAppChannel, request: TranscriptionRequestedPayload): Promise<void> {
        const heard: Heard = await this.listener.hear(sender, request, channel);
        if (heard.state === 'gone') {
            return;
        }
        if (heard.state === 'paused') {
            await this.replier.pausedNotice(heard.peer, sender.linkId, sender.locale, heard.resetsAt);
            return;
        }
        if (heard.state === 'reply') {
            await this.replier.text(heard.peer, heard.text);
            this.telemetry.routed(heard.route, sender.linkId, null);
            return;
        }
        await this.conversation.route({ sender, message: transcribedMessage(request, heard, channel), channel });
    }
}

function transcribedMessage(
    request: TranscriptionRequestedPayload,
    heard: Extract<Heard, { state: 'heard' }>,
    channel: WhatsAppChannel
): InboundMessage {
    return {
        wamid: request.wamid,
        from: heard.peer,
        phoneNumberId: channel.phoneNumberId,
        kind: 'audio',
        text: heard.text,
        timestamp: heard.at,
        ...(request.contextWamid === undefined ? {} : { contextWamid: request.contextWamid })
    };
}
