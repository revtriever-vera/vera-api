import { JsonObject } from '../../../core/llm/llm.types';
import { AppLocale } from '../../../shared/i18n/locale';
import { HELP_CATALOG } from './help/help-catalog';
import { RoleCheck, screenAccessOf } from './help/help-answers';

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

const CLOSED_PLAN_TEXTS: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'O limite de IA do mês desta conta acabou, ou o plano não libera a IA. Diga que volta quando o mês virar, que o Premium tem um limite maior e que só o papel em papel muda o plano; não dê link.',
    en: 'This account used up its AI limit for the month, or the plan does not allow the AI. Tell them it comes back when the month turns, that Premium has a higher limit and that only the role in papel changes the plan; give no link.'
};

export function dataLockedPayload(lock: DataLock, locale: AppLocale, canOpen: RoleCheck): JsonObject {
    const access: JsonObject = screenAccessOf(HELP_CATALOG, lock === DATA_LOCKS.premium ? PLAN_LINK : PRIVACY_LINK, locale, canOpen);
    const texto: string = access.semAcesso === true && lock === DATA_LOCKS.premium ? CLOSED_PLAN_TEXTS[locale] : TEXTS[lock][locale];
    return { motivo: lock, texto, ...access };
}
