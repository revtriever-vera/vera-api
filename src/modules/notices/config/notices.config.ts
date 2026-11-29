import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { isLocalSchema } from '../../../shared/config/environment.schema';
import { stripTrailing } from '../../../shared/utils/strip-trailing';
import { NoticeCenterSettings, NoticeWhatsAppSettings } from '../domain/notices.types';

const DEFAULT_PUBLIC_API_URL: string = 'http://localhost:3333';
const DEFAULT_APP_URL: string = 'http://localhost:5173';
const HOURS_IN_DAY: number = 24;

function blankAsUndefined(value: unknown): unknown {
    return typeof value === 'string' && value.trim().length === 0 ? undefined : value;
}

const count = z.coerce.number().int().min(0);
const hour = z.coerce.number().int().min(0).max(HOURS_IN_DAY);

const schema = z
    .object({
        IS_LOCAL: isLocalSchema,
        PUBLIC_API_URL: z.preprocess(blankAsUndefined, z.string().trim().url().default(DEFAULT_PUBLIC_API_URL)),
        APP_URL: z.preprocess(blankAsUndefined, z.string().trim().url().default(DEFAULT_APP_URL)),
        NOTICES_DELIVERY_ENABLED: z.preprocess(blankAsUndefined, z.enum(['true', 'false']).default('false')),
        NOTICES_MAX_LINES: z.preprocess(blankAsUndefined, count.default(3)),
        NOTICES_MAX_PER_DAY: z.preprocess(blankAsUndefined, count.default(1)),
        NOTICES_MAX_PER_WEEK: z.preprocess(blankAsUndefined, count.default(3)),
        NOTICES_WINDOW_START_HOUR: z.preprocess(blankAsUndefined, hour.default(9)),
        NOTICES_WINDOW_END_HOUR: z.preprocess(blankAsUndefined, hour.default(21)),
        NOTICES_DELIVERY_WAIT_MINUTES: z.preprocess(blankAsUndefined, count.default(10)),
        NOTICES_RETENTION_DAYS: z.preprocess(blankAsUndefined, count.default(90)),
        NOTICES_WHATSAPP_ENABLED: z.preprocess(blankAsUndefined, z.enum(['true', 'false']).default('false')),
        NOTICES_WHATSAPP_MAX_TEMPLATES_MONTH: z.preprocess(blankAsUndefined, count.default(12))
    })
    .refine((value): boolean => value.NOTICES_WINDOW_START_HOUR < value.NOTICES_WINDOW_END_HOUR, {
        path: ['NOTICES_WINDOW_END_HOUR'],
        message: 'NOTICES_WINDOW_END_HOUR precisa ser maior que NOTICES_WINDOW_START_HOUR'
    });

export interface NoticesSettings {
    readonly PUBLIC_API_URL: string;
    readonly APP_URL: string;
    /** Rota de desenvolvimento e o tipo de aviso de teste: só com IS_LOCAL=true. */
    readonly NOTICES_DEV_ROUTES: boolean;
    readonly center: NoticeCenterSettings;
    /** O canal WhatsApp dos avisos: desligado por padrão em todos os ambientes; só o dono liga em produção. */
    readonly whatsapp: NoticeWhatsAppSettings;
}

export function parseNoticesConfig(env: NodeJS.ProcessEnv): NoticesSettings {
    const parsed: z.infer<typeof schema> = schema.parse(env);
    return {
        PUBLIC_API_URL: stripTrailing(parsed.PUBLIC_API_URL, '/'),
        APP_URL: stripTrailing(parsed.APP_URL, '/'),
        NOTICES_DEV_ROUTES: parsed.IS_LOCAL,
        center: {
            enabled: parsed.NOTICES_DELIVERY_ENABLED === 'true',
            maxLines: parsed.NOTICES_MAX_LINES,
            maxPerDay: parsed.NOTICES_MAX_PER_DAY,
            maxPerWeek: parsed.NOTICES_MAX_PER_WEEK,
            windowStartHour: parsed.NOTICES_WINDOW_START_HOUR,
            windowEndHour: parsed.NOTICES_WINDOW_END_HOUR,
            waitMinutes: parsed.NOTICES_DELIVERY_WAIT_MINUTES,
            retentionDays: parsed.NOTICES_RETENTION_DAYS
        },
        whatsapp: {
            enabled: parsed.NOTICES_WHATSAPP_ENABLED === 'true',
            maxTemplatesPerMonth: parsed.NOTICES_WHATSAPP_MAX_TEMPLATES_MONTH
        }
    };
}

export const noticesConfig = registerAs('notices', (): NoticesSettings => parseNoticesConfig(process.env));
