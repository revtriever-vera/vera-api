import { JsonObject } from '../../../core/llm/llm.types';
import { AppLocale } from '../../../shared/i18n/locale';

export const DATA_LOCKED_TOOL: string = 'data_locked';

export const DATA_LOCKS: { readonly premium: 'premium'; readonly permission: 'permission' } = {
    premium: 'premium',
    permission: 'permission'
} as const;
export type DataLock = (typeof DATA_LOCKS)[keyof typeof DATA_LOCKS];

const PLAN_LINK: string = '/settings/plan';
const PRIVACY_LINK: string = '/settings/privacy';

const TEXTS: Readonly<Record<DataLock, Readonly<Record<AppLocale, string>>>> = {
    premium: {
        'pt-BR':
            'O limite de IA do mês desta conta acabou, ou o plano não libera a IA. Diga que volta quando o mês virar, que o Premium tem um limite maior, e dê o link do plano.',
        en: 'This account used up its AI limit for the month, or the plan does not allow the AI. Tell them it comes back when the month turns, that Premium has a higher limit, and give the plan link.'
    },
    permission: {
        'pt-BR':
            'O plano permite, mas falta a pessoa permitir o envio dos números à IA. Diga para permitir em dados e privacidade e dê o link.',
        en: 'The plan allows it, but the person has not allowed sending the figures to the AI. Tell them to allow it in data and privacy and give the link.'
    }
};

export function dataLockedPayload(lock: DataLock, locale: AppLocale): JsonObject {
    return { motivo: lock, texto: TEXTS[lock][locale], link: lock === DATA_LOCKS.premium ? PLAN_LINK : PRIVACY_LINK };
}
