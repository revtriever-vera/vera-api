import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { pixRefusalText } from '../../ai-assistant/services/ask-vera.service';
import type { InboundMessage, WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import type { ResolvedSender } from '../../whatsapp-link/services/link-resolver.service';
import { LinkUnlinkService } from '../../whatsapp-link/services/link-unlink.service';
import { ChatRoute, RouterFacts, routeOf } from '../domain/conversation-router';
import { audioTextsFor, chatTextsFor, ChatTexts, invitingTextsFor } from '../domain/fixed-replies';
import { CHAT_ROUTES } from '../domain/whatsapp-chat.types';
import { ChatFactsService } from './chat-facts.service';
import { ChatInteractionsService } from './chat-interactions.service';
import { ChatReplier } from './chat-replier.service';
import { ChatTelemetry } from './chat-telemetry.service';
import { ChatTurnScheduler, ScheduleOutcome } from './chat-turn.scheduler';

export type Exchange = {
    readonly sender: ResolvedSender;
    readonly message: InboundMessage;
    readonly channel: WhatsAppChannel;
};

@Injectable()
export class ChatConversation {
    public constructor(
        private readonly replier: ChatReplier,
        private readonly facts: ChatFactsService,
        private readonly interactions: ChatInteractionsService,
        private readonly scheduler: ChatTurnScheduler,
        private readonly unlinker: LinkUnlinkService,
        private readonly telemetry: ChatTelemetry
    ) {}

    public async serve(exchange: Exchange): Promise<void> {
        await this.replier.markRead(exchange.channel, exchange.message.wamid);
        await this.route(exchange);
    }

    public async route(exchange: Exchange): Promise<void> {
        const started: number = Date.now();
        const facts: RouterFacts = await this.facts.of(exchange.message, exchange.sender.linkId);
        const route: ChatRoute = routeOf(facts);
        const queued: boolean = await this.perform(route, exchange, facts.audio === 'on');
        this.telemetry.routed(route.name, exchange.sender.linkId, queued ? null : Date.now() - started);
    }

    private async perform(route: ChatRoute, exchange: Exchange, audioOn: boolean): Promise<boolean> {
        const { sender, message } = exchange;
        const texts: ChatTexts = chatTextsFor(sender.locale);
        const inviting: Pick<ChatTexts, 'unsupported' | 'help'> = invitingTextsFor(sender.locale, audioOn);
        const fixed: Readonly<Record<string, string>> = {
            [CHAT_ROUTES.unsupported]: inviting.unsupported,
            [CHAT_ROUTES.help]: inviting.help,
            [CHAT_ROUTES.pixRefusal]: pixRefusalText(sender.locale),
            [CHAT_ROUTES.audioUntranscribable]: audioTextsFor(sender.locale).untranscribable,
            [CHAT_ROUTES.audioUnavailable]: texts.unavailable
        };
        const reply: string | undefined = fixed[route.name];
        if (reply !== undefined) {
            await this.replier.text(message.from, reply);
            return false;
        }
        return this.performDynamic(route, exchange);
    }

    private async performDynamic(route: ChatRoute, exchange: Exchange): Promise<boolean> {
        const { sender, message } = exchange;
        if (route.name === CHAT_ROUTES.ask || route.name === CHAT_ROUTES.audio) {
            return this.schedule(route, exchange);
        }
        if (route.name === CHAT_ROUTES.premiumRequired) {
            await this.premiumEnded(exchange);
            return false;
        }
        if (route.name === CHAT_ROUTES.paused) {
            await this.replier.pausedNotice(message.from, sender.linkId, sender.locale, await this.facts.resetsAt());
            return false;
        }
        const text: string | null = await this.interact(route, exchange);
        if (text !== null) {
            await this.replier.text(message.from, text);
        }
        return false;
    }

    private async interact(route: ChatRoute, exchange: Exchange): Promise<string | null> {
        const { sender, message } = exchange;
        if (route.name === CHAT_ROUTES.noConsent) {
            return this.replier.noConsentBody(sender.locale);
        }
        if (route.name === CHAT_ROUTES.button) {
            return this.interactions.button(sender.linkId, message, sender.locale);
        }
        if (route.name === CHAT_ROUTES.typedConfirmation) {
            return this.interactions.typed(sender.linkId, route.tap, sender.locale);
        }
        return route.name === CHAT_ROUTES.reminderCommand ? this.interactions.reminder(route.command, sender.locale) : null;
    }

    private async schedule(route: ChatRoute, exchange: Exchange): Promise<boolean> {
        const { sender, message, channel } = exchange;
        const outcome: ScheduleOutcome =
            route.name === CHAT_ROUTES.audio
                ? await this.scheduler.listen(sender.linkId, message, channel)
                : await this.scheduler.schedule(sender.linkId, message);
        if (outcome.state === 'queued') {
            return true;
        }
        if (outcome.state === 'cap_reached') {
            await this.replier.pausedNotice(message.from, sender.linkId, sender.locale, outcome.resetsAt);
            return false;
        }
        this.telemetry.limited();
        if (outcome.notice) {
            await this.replier.text(message.from, chatTextsFor(sender.locale).limited);
        }
        return false;
    }

    private async premiumEnded(exchange: Exchange): Promise<void> {
        const { sender, message, channel } = exchange;
        await this.replier.directText(channel, message.from, chatTextsFor(sender.locale).premiumEnded);
        await this.unlink(sender.linkId);
    }

    @UsingTransaction()
    private async unlink(linkId: string): Promise<void> {
        await this.unlinker.unlinkPremiumEnded(linkId);
    }
}
