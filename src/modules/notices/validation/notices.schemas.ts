import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { NOTICE_CHANNELS, NOTICE_GROUPS } from '../domain/notices.types';

export const noticeSettingSchema = z.object({
    type: z.string().describe('Notice type code, for example `goal_behind`'),
    enabled: z.boolean().describe('Whether the signed-in person receives this notice by e-mail; true until they turn it off')
});

const GROUP_KEYS: string = NOTICE_GROUPS.map((group: string): string => `\`${group}\``).join(', ');

export const noticeGroupSettingSchema = z.object({
    key: z.string().describe(`Notice group key, one of ${GROUP_KEYS}`),
    enabled: z.boolean().describe('Whether the signed-in person receives this group: true when at least one type of the group is on'),
    types: z.array(z.string()).describe('Notice type codes that belong to this group, sorted by type')
});

const CHANNEL_VALUES = [NOTICE_CHANNELS.whatsapp, NOTICE_CHANNELS.email] as const;

export const noticeChannelSchema = z.object({
    current: z
        .enum(CHANNEL_VALUES)
        .describe(
            'Channel the notices of the signed-in person go out by: `whatsapp` for a Premium person with a linked number who did not ' +
                'choose e-mail, `email` otherwise'
        ),
    options: z
        .array(z.enum(CHANNEL_VALUES))
        .describe(
            'Channels the signed-in person can choose: `whatsapp` and `email` with Premium and a linked number, only `email` otherwise'
        )
});

export const updateNoticeChannelSchema = z
    .object({
        channel: z.enum(CHANNEL_VALUES).describe('Channel to receive the notices by; `whatsapp` needs Premium and a linked number')
    })
    .strict();

export class UpdateNoticeChannelDto extends createZodDto(updateNoticeChannelSchema) {}

export const noticePreferencesSchema = z.object({
    items: z.array(noticeSettingSchema).describe('One entry per notice type the platform can send, sorted by type'),
    groups: z
        .array(noticeGroupSettingSchema)
        .describe('One entry per notice group that has at least one registered type, in the fixed order of the groups'),
    pausedUntil: z
        .string()
        .datetime()
        .nullable()
        .describe('Until when every notice of the signed-in person is paused (ISO 8601, UTC); null when not paused'),
    channel: noticeChannelSchema.describe('Channel the notices go out by and the channels the signed-in person can choose')
});

export const updateNoticeGroupSchema = z
    .object({
        key: z.string().trim().min(1).max(64).describe('Notice group key, one of the groups returned by GET /notifications/preferences'),
        enabled: z.boolean().describe('true to receive every notice of the group, false to stop receiving all of them')
    })
    .strict();

export class UpdateNoticeGroupDto extends createZodDto(updateNoticeGroupSchema) {}

export const noticePauseSchema = z.object({
    pausedUntil: z
        .string()
        .datetime()
        .nullable()
        .describe('Until when every notice of the signed-in person is paused (ISO 8601, UTC); null after the pause is undone')
});

export const updateNoticePreferenceSchema = z
    .object({
        type: z.string().trim().min(1).max(64).describe('Notice type code, one of the types returned by GET /notifications/preferences'),
        enabled: z.boolean().describe('true to receive the notice by e-mail, false to stop receiving it')
    })
    .strict();

export class UpdateNoticePreferenceDto extends createZodDto(updateNoticePreferenceSchema) {}

export const unsubscribeParamsSchema = z.object({
    token: z.string().min(1).max(512).describe('Signed token from the unsubscribe link in the e-mail footer')
});

export class UnsubscribeParamsDto extends createZodDto(unsubscribeParamsSchema) {}

export const unsubscribeResultSchema = z.object({
    type: z
        .string()
        .describe(
            'Notice type code the person no longer receives; several codes joined by a comma when the link came from a grouped e-mail'
        )
});

export type NoticePreferencesView = z.infer<typeof noticePreferencesSchema>;
export type NoticeSettingView = z.infer<typeof noticeSettingSchema>;
export type NoticeGroupSettingView = z.infer<typeof noticeGroupSettingSchema>;
export type NoticePauseView = z.infer<typeof noticePauseSchema>;
export type NoticeChannelBody = z.infer<typeof noticeChannelSchema>;
export type UnsubscribeResult = z.infer<typeof unsubscribeResultSchema>;

export const noticesDailyLinesSchema = z
    .array(z.object({ text: z.string().min(1), url: z.string().min(1) }))
    .min(1)
    .describe('Lines of the daily notices e-mail, most important first');

export const noticesDailyStopsSchema = z
    .array(z.object({ group: z.enum(NOTICE_GROUPS), url: z.string().min(1) }))
    .describe('One opt-out link per notice group present in the e-mail');

export type NoticesDailyLines = z.infer<typeof noticesDailyLinesSchema>;
export type NoticesDailyStops = z.infer<typeof noticesDailyStopsSchema>;

export const noticeDeliveryPayloadSchema = z.object({
    companyId: z.string().uuid(),
    userId: z.string().uuid(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

export const noticeSummaryPayloadSchema = z.object({
    companyId: z.string().uuid(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

export const noticeFeedItemSchema = z.object({
    id: z.string().uuid().describe('Notice id'),
    type: z.string().describe('Notice type code, for example `recurring_due`'),
    text: z.string().describe('The notice line, already written in the language of the signed-in person'),
    path: z.string().describe('Path inside the web app that the notice points to, always starting with `/`'),
    createdAt: z.string().datetime().describe('When the notice was raised (ISO 8601, UTC)'),
    sent: z.boolean().describe('Whether the notice went out in a message (e-mail or WhatsApp); false when it stayed only in this list'),
    seen: z.boolean().describe('Whether the person already marked the list as seen after this notice was raised')
});

export const noticeFeedSchema = z.object({
    items: z.array(noticeFeedItemSchema).describe('Notices of the signed-in person raised in the last 30 days, newest first'),
    unseen: z.number().int().min(0).describe('How many of the listed notices were not seen yet')
});

export const noticeFeedSeenSchema = z.object({
    seen: z.number().int().min(0).describe('How many notices were marked as seen by this call')
});

const LOCAL_DATE_PATTERN: RegExp = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const devNoticeSchema = z
    .object({
        text: z.string().trim().min(1).max(280).describe('Text of the test notice line'),
        priority: z.number().int().min(0).max(99).default(5).describe('Priority of the test notice; lower goes first'),
        expiresOn: z
            .string()
            .regex(LOCAL_DATE_PATTERN)
            .optional()
            .describe('Last local date (YYYY-MM-DD) the notice is still worth sending; defaults to today in the company time zone'),
        path: z.string().startsWith('/').max(200).default('/').describe('Path inside the app the line points to')
    })
    .strict();

export class DevNoticeDto extends createZodDto(devNoticeSchema) {}

export const devNoticeResultSchema = z.object({
    raised: z.number().int().describe('Members who got the test notice'),
    skipped: z.number().int().describe('Members skipped because they turned the type off')
});

export type NoticeFeedView = z.infer<typeof noticeFeedSchema>;
export type NoticeFeedItemView = z.infer<typeof noticeFeedItemSchema>;
export type NoticeFeedSeenView = z.infer<typeof noticeFeedSeenSchema>;
export type DevNoticeInput = z.infer<typeof devNoticeSchema>;
export type DevNoticeResult = z.infer<typeof devNoticeResultSchema>;
