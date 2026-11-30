import { Insertable, Selectable } from 'kysely';
import {
    NoticeChannelChoices,
    NoticeMessages,
    NoticePauses,
    NoticePreferences,
    Notices,
    NoticeSends,
    NoticeSummaryChains
} from '../../../core/database/generated/database.types';
import { AppLocale } from '../../../shared/i18n/locale';

export type NoticePreference = Selectable<NoticePreferences>;
export type NoticeSend = Selectable<NoticeSends>;
export type NoticeRow = Selectable<Notices>;
export type NewNoticeRow = Insertable<Notices>;
export type NoticeMessageRow = Selectable<NoticeMessages>;
export type NoticePause = Selectable<NoticePauses>;
export type NoticeChannelChoice = Selectable<NoticeChannelChoices>;
export type NoticeSummaryChain = Selectable<NoticeSummaryChains>;

export const NOTICE_PAUSE_DAYS: number = 7;

export const NOTICE_GROUPS = ['weekly_summary', 'income_maturity', 'bills', 'goals', 'portfolio_events', 'monthly_review'] as const;
export type NoticeGroup = (typeof NOTICE_GROUPS)[number];

export type NoticeData = Readonly<Record<string, string>>;

export interface NoticeLine {
    readonly text: string;
    readonly path: string;
}

export type NoticeLineRenderer = (data: NoticeData, locale: AppLocale) => NoticeLine;

export interface NoticeTypeDefinition {
    readonly type: string;
    readonly template: string;
    readonly group: NoticeGroup;
    readonly priority: number;
    readonly line?: NoticeLineRenderer;
    /** Falso tira o tipo da lista de preferências (tipo de teste ou aposentado); ele continua valendo no descadastro. */
    readonly listed?: boolean;
    /** Verdadeiro guarda o aviso só no sino do app: nunca vai por e-mail nem WhatsApp, nem acorda o resumo semanal. */
    readonly inAppOnly?: boolean;
}

export const NOTICE_STATUSES = {
    pending: 'pending',
    sent: 'sent',
    listOnly: 'list_only',
    expired: 'expired'
} as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[keyof typeof NOTICE_STATUSES];

export const LIST_ONLY_REASONS = {
    dailyLimit: 'daily_limit',
    weeklyLimit: 'weekly_limit',
    failed: 'failed',
    deliveryDisabled: 'delivery_disabled',
    windowClosed: 'window_closed',
    paused: 'paused',
    inAppOnly: 'in_app_only'
} as const;
export type ListOnlyReason = (typeof LIST_ONLY_REASONS)[keyof typeof LIST_ONLY_REASONS];

export const MESSAGE_STATUSES = {
    prepared: 'prepared',
    delivered: 'delivered',
    failed: 'failed'
} as const;

export const MESSAGE_KINDS = {
    notice: 'notice',
    summary: 'summary'
} as const;
export type NoticeMessageKind = (typeof MESSAGE_KINDS)[keyof typeof MESSAGE_KINDS];

export const NOTICE_CHANNELS = {
    whatsapp: 'whatsapp',
    email: 'email'
} as const;
export type NoticeChannel = (typeof NOTICE_CHANNELS)[keyof typeof NOTICE_CHANNELS];

const CHANNEL_VALUES: ReadonlySet<string> = new Set<string>(Object.values(NOTICE_CHANNELS));

function isNoticeChannel(value: string): value is NoticeChannel {
    return CHANNEL_VALUES.has(value);
}

export function channelOrEmail(value: string): NoticeChannel {
    return isNoticeChannel(value) ? value : NOTICE_CHANNELS.email;
}

export const MESSAGE_FORMATS = {
    text: 'text',
    template: 'template'
} as const;
export type NoticeMessageFormat = (typeof MESSAGE_FORMATS)[keyof typeof MESSAGE_FORMATS];

export interface DispatchResult {
    readonly channel: NoticeChannel;
    readonly format: NoticeMessageFormat | null;
    readonly providerMessageId: string | null;
}

export const EMAIL_DISPATCH: DispatchResult = { channel: NOTICE_CHANNELS.email, format: null, providerMessageId: null };

export interface NoticeChannelView {
    readonly current: NoticeChannel;
    readonly options: NoticeChannel[];
}

export const WHATSAPP_FALLBACKS = {
    noLink: 'no_link',
    costPaused: 'cost_paused',
    templateLimit: 'template_limit',
    capReached: 'cap_reached',
    templateUnavailable: 'template_unavailable',
    providerDisabled: 'provider_disabled',
    priceUnavailable: 'price_unavailable'
} as const;
export type WhatsAppFallback = (typeof WHATSAPP_FALLBACKS)[keyof typeof WHATSAPP_FALLBACKS];

export interface NoticeWhatsAppSettings {
    readonly enabled: boolean;
    readonly maxTemplatesPerMonth: number;
}

export interface NoticeInsert {
    readonly userId: string;
    readonly type: string;
    readonly key: string;
    readonly data: NoticeData;
    readonly priority: number;
    readonly status: NoticeStatus;
    readonly reason: string | null;
    readonly expiresOn: string;
    readonly deliverOn: string | null;
}

export interface SentPatch {
    readonly messageId: string;
    readonly channel: NoticeChannel;
    readonly sentOn: string;
}

export interface RaiseNoticeRequest {
    readonly type: string;
    readonly key: string;
    readonly data: NoticeData;
    readonly expiresOn: string;
    readonly userId?: string;
    readonly priority?: number;
}

export interface RaiseOutcome {
    readonly raised: number;
    readonly skipped: number;
}

export interface DeliverySlot {
    readonly date: string;
    readonly at: Date;
}

export interface NoticeCenterSettings {
    readonly enabled: boolean;
    readonly maxLines: number;
    readonly maxPerDay: number;
    readonly maxPerWeek: number;
    readonly windowStartHour: number;
    readonly windowEndHour: number;
    readonly waitMinutes: number;
    readonly retentionDays: number;
}

export interface NewNoticeMessage {
    readonly userId: string;
    readonly kind: NoticeMessageKind;
    readonly localDate: string;
    readonly slot: number;
    readonly channel: NoticeChannel;
    readonly title: string;
    readonly body: string;
    readonly noticeIds: readonly string[];
}

export interface NoticeRequest {
    readonly type: string;
    readonly key: string;
    readonly props: Readonly<Record<string, string>>;
    readonly userId?: string;
}

export interface DigestEntry {
    readonly type: string;
    readonly key: string;
    readonly data: Readonly<Record<string, string>>;
}

export interface DigestRequest {
    readonly entries: readonly DigestEntry[];
    readonly props: Readonly<Record<string, string>>;
}

export const DIGEST_ENTRIES_PROP: string = 'entries';
export const DIGEST_UNSUBSCRIBE_PROP: string = 'unsubscribeUrls';
export const DIGEST_APP_URL_PROP: string = 'appUrl';

export interface NoticeOutcome {
    readonly sent: number;
    readonly skipped: number;
}

export interface NoticeSetting {
    readonly type: string;
    readonly enabled: boolean;
}

export interface NoticeGroupSetting {
    readonly key: NoticeGroup;
    readonly enabled: boolean;
    readonly types: readonly string[];
}

export const EXPORT_PAGE: number = 500;
