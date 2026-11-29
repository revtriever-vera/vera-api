import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PaidSendMeter } from '../../../core/usage/services/paid-send-meter.service';
import { PaidUsageMeter } from '../../../core/usage/services/paid-usage-meter.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { AppError } from '../../../shared/errors/app.error';
import { AppLocale } from '../../../shared/i18n/locale';
import { PlanGateService } from '../../plans/services/plan-gate.service';
import { NOTICE_BUTTON_ACTIONS, noticeButtonIdOf } from '../../whatsapp-chat/services/notice-buttons.port';
import {
    NOTICE_TEMPLATE_KEY,
    SUMMARY_TEMPLATE_KEY,
    TemplateLanguage,
    WhatsAppOutboundService
} from '../../whatsapp/services/whatsapp-outbound.service';
import { WhatsAppWindowService } from '../../whatsapp/services/whatsapp-window.service';
import { LinkContact, LinkContactService } from '../../whatsapp-link/services/link-contact.service';
import { noticesConfig } from '../config/notices.config';
import { oneSentence } from '../domain/notice-message-compose';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { noticeWhatsAppCopyFor, NoticeWhatsAppCopy } from '../domain/notice-whatsapp-copy';
import {
    DispatchResult,
    MESSAGE_FORMATS,
    MESSAGE_KINDS,
    NOTICE_CHANNELS,
    WHATSAPP_FALLBACKS,
    WhatsAppFallback
} from '../domain/notices.types';
import type { OutgoingNoticeMessage } from './notice-dispatcher.service';

export type WhatsAppAttempt =
    { readonly kind: 'sent'; readonly result: DispatchResult } | { readonly kind: 'fallback'; readonly reason: WhatsAppFallback };

const SEND_TASK: string = 'notice';
const WINDOW_CLOSED_CODE: string = 'whatsapp.window_closed';
const REFUSALS: Readonly<Record<string, WhatsAppFallback>> = {
    'whatsapp.template_unavailable': WHATSAPP_FALLBACKS.templateUnavailable,
    'whatsapp.provider_disabled': WHATSAPP_FALLBACKS.providerDisabled,
    'usage.price_unavailable': WHATSAPP_FALLBACKS.priceUnavailable
};

function languageOf(locale: AppLocale): TemplateLanguage {
    return locale === 'pt-BR' ? 'pt_BR' : 'en';
}

function codeOf(error: unknown): string | null {
    return error instanceof AppError ? error.code : null;
}

function fallback(reason: WhatsAppFallback): WhatsAppAttempt {
    return { kind: 'fallback', reason };
}

export function templateHeadlineOf(message: OutgoingNoticeMessage): string {
    const others: number = message.lines.length - 1;
    if (message.kind === MESSAGE_KINDS.summary || others <= 0) {
        return oneSentence(message.title);
    }
    return oneSentence(`${message.title} ${noticeWhatsAppCopyFor(message.recipient.locale).more(others)}`);
}

@Injectable()
export class NoticeWhatsAppSender {
    public constructor(
        private readonly outbound: WhatsAppOutboundService,
        private readonly window: WhatsAppWindowService,
        private readonly links: LinkContactService,
        private readonly gate: PlanGateService,
        private readonly sendMeter: PaidSendMeter,
        private readonly usage: PaidUsageMeter,
        private readonly messages: NoticeMessageDomain,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public async send(message: OutgoingNoticeMessage): Promise<WhatsAppAttempt> {
        const contact: LinkContact | null = await this.contactOf(message.recipient.userId);
        if (contact === null) {
            return fallback(WHATSAPP_FALLBACKS.noLink);
        }
        if (await this.window.isOpen(contact.peer)) {
            const text: WhatsAppAttempt | null = await this.sendText(message, contact);
            if (text !== null) {
                return text;
            }
        }
        if ((await this.gate.stateOf('whatsapp')) !== 'available') {
            return fallback(WHATSAPP_FALLBACKS.costPaused);
        }
        if (await this.templateLimitReached(message)) {
            return fallback(WHATSAPP_FALLBACKS.templateLimit);
        }
        return this.sendTemplate(message, contact);
    }

    private async contactOf(userId: string): Promise<LinkContact | null> {
        const linkId: string | null = await this.links.liveLinkIdOfUser(userId);
        return linkId === null ? null : this.links.contactOf(linkId);
    }

    private async sendText(message: OutgoingNoticeMessage, contact: LinkContact): Promise<WhatsAppAttempt | null> {
        const copy: NoticeWhatsAppCopy = noticeWhatsAppCopyFor(message.recipient.locale);
        try {
            const id: string = await this.outbound.enqueueInteractive(contact.peer, {
                body: message.body,
                choices: [{ id: noticeButtonIdOf(NOTICE_BUTTON_ACTIONS.stop, message.messageId), title: copy.stop[message.kind] }]
            });
            return { kind: 'sent', result: { channel: NOTICE_CHANNELS.whatsapp, format: MESSAGE_FORMATS.text, providerMessageId: id } };
        } catch (error: unknown) {
            if (codeOf(error) === WINDOW_CLOSED_CODE) {
                return null;
            }
            return this.refusalOf(error);
        }
    }

    private async sendTemplate(message: OutgoingNoticeMessage, contact: LinkContact): Promise<WhatsAppAttempt> {
        try {
            await this.usage.assertRoom({ feature: 'whatsapp', task: SEND_TASK, estimateMicros: await this.sendMeter.estimate('utility') });
            const id: string = await this.enqueueTemplate(message, contact);
            await this.sendMeter.record({
                kind: 'whatsapp_template',
                category: 'utility',
                task: SEND_TASK,
                referenceId: message.messageId
            });
            return { kind: 'sent', result: { channel: NOTICE_CHANNELS.whatsapp, format: MESSAGE_FORMATS.template, providerMessageId: id } };
        } catch (error: unknown) {
            return this.refusalOf(error);
        }
    }

    private async enqueueTemplate(message: OutgoingNoticeMessage, contact: LinkContact): Promise<string> {
        return this.outbound.enqueueTemplate(
            contact.peer,
            message.kind === MESSAGE_KINDS.summary ? SUMMARY_TEMPLATE_KEY : NOTICE_TEMPLATE_KEY,
            languageOf(message.recipient.locale),
            [templateHeadlineOf(message)],
            [
                noticeButtonIdOf(NOTICE_BUTTON_ACTIONS.details, message.messageId),
                noticeButtonIdOf(NOTICE_BUTTON_ACTIONS.stop, message.messageId)
            ]
        );
    }

    private async templateLimitReached(message: OutgoingNoticeMessage): Promise<boolean> {
        const monthStart: string = `${message.localDate.slice(0, 7)}-01`;
        const used: number = await this.messages.templatesOfUserBetween(message.recipient.userId, monthStart, message.localDate);
        return used >= this.config.whatsapp.maxTemplatesPerMonth;
    }

    private refusalOf(error: unknown): WhatsAppAttempt {
        if (error instanceof CapReachedError) {
            return fallback(WHATSAPP_FALLBACKS.capReached);
        }
        const reason: WhatsAppFallback | undefined = REFUSALS[codeOf(error) ?? ''];
        if (reason === undefined) {
            throw error;
        }
        return fallback(reason);
    }
}
