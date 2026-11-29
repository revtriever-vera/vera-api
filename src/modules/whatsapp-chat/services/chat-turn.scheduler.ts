import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PaidUsageMeter } from '../../../core/usage/services/paid-usage-meter.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { LLM_TASKS } from '../../../core/llm/llm.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import type { InboundMessage, WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import { WhatsAppChannelService } from '../../whatsapp/services/whatsapp-channel.service';
import { whatsappChatConfig } from '../config/whatsapp-chat.config';
import {
    ROOM_ESTIMATE_MICROS,
    TRANSCRIBE_ATTEMPTS,
    TRANSCRIBE_BACKOFF_MS,
    TURN_ATTEMPTS,
    TURN_BACKOFF_MS
} from '../domain/whatsapp-chat.types';
import { TranscriptionRequestedPayload } from '../validation/whatsapp-chat-jobs.schemas';
import { ChatLimitsService, QuestionAllowance } from './chat-limits.service';

export type ScheduleOutcome =
    | { readonly state: 'queued' }
    | { readonly state: 'limited'; readonly notice: boolean }
    | { readonly state: 'cap_reached'; readonly resetsAt: string | null };

const ASK_TASK: string = 'ask_vera';

@Injectable()
export class ChatTurnScheduler {
    public constructor(
        private readonly limits: ChatLimitsService,
        private readonly meter: PaidUsageMeter,
        private readonly publisher: QueuePublisherPort,
        private readonly channels: WhatsAppChannelService,
        @Inject(whatsappChatConfig.KEY) private readonly config: ConfigType<typeof whatsappChatConfig>
    ) {}

    public async schedule(linkId: string, message: InboundMessage): Promise<ScheduleOutcome> {
        const refused: ScheduleOutcome | null = await this.refusal(linkId, ASK_TASK, message.kind !== 'audio');
        if (refused !== null) {
            return refused;
        }
        await this.publishTurn(linkId, message);
        return { state: 'queued' };
    }

    public async listen(linkId: string, message: InboundMessage, channel: WhatsAppChannel): Promise<ScheduleOutcome> {
        const refused: ScheduleOutcome | null = await this.refusal(linkId, LLM_TASKS.audioTranscribe, true);
        if (refused !== null) {
            return refused;
        }
        await this.publishTranscription(linkId, message, channel);
        return { state: 'queued' };
    }

    private async refusal(linkId: string, task: string, countsAsQuestion: boolean): Promise<ScheduleOutcome | null> {
        const allowance: QuestionAllowance = countsAsQuestion ? await this.limits.allowQuestion(linkId) : 'allowed';
        if (allowance !== 'allowed') {
            return { state: 'limited', notice: allowance === 'limited_notice' };
        }
        try {
            await this.meter.assertRoom({ feature: 'whatsapp', task, estimateMicros: ROOM_ESTIMATE_MICROS });
        } catch (error: unknown) {
            if (error instanceof CapReachedError) {
                return { state: 'cap_reached', resetsAt: typeof error.meta?.['resetsAt'] === 'string' ? error.meta['resetsAt'] : null };
            }
            throw error;
        }
        return null;
    }

    private async publishTurn(linkId: string, message: InboundMessage): Promise<void> {
        await this.publisher.publish(
            QUEUES.whatsapp,
            MESSAGE_TYPES.whatsappTurnRequested,
            { wamid: message.wamid, linkId, ...(message.contextWamid === undefined ? {} : { contextWamid: message.contextWamid }) },
            {
                jobId: `wa-turn-${message.wamid}`,
                delayMs: this.config.WHATSAPP_CHAT_COALESCE_MS,
                attempts: TURN_ATTEMPTS,
                backoffDelayMs: TURN_BACKOFF_MS
            }
        );
    }

    private async publishTranscription(linkId: string, message: InboundMessage, channel: WhatsAppChannel): Promise<void> {
        const payload: TranscriptionRequestedPayload = {
            wamid: message.wamid,
            linkId,
            channelKey: this.channels.keyOf(channel),
            mediaId: message.media?.id ?? '',
            ...(message.contextWamid === undefined ? {} : { contextWamid: message.contextWamid })
        };
        await this.publisher.publish(QUEUES.whatsapp, MESSAGE_TYPES.whatsappTranscriptionRequested, payload, {
            jobId: `wa-transcribe-${message.wamid}`,
            attempts: TRANSCRIBE_ATTEMPTS,
            backoffDelayMs: TRANSCRIBE_BACKOFF_MS
        });
    }
}
