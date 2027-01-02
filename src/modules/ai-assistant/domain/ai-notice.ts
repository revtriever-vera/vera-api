import type { AppLocale } from '../../../shared/i18n/locale';

export const AI_NOTICE_VERSION: number = 1;
export const UNIFIED_NOTICE_VERSION: number = 2;

const SCOPE: Readonly<Record<AppLocale, (hosted: boolean) => string>> = {
    'pt-BR': (hosted: boolean): string =>
        'Para ler seus arquivos e prints, responder perguntas e fazer resumos, a Vera envia esses dados ' +
        `a um modelo de inteligência artificial${hosted ? ', por um serviço da Vercel' : ''}. ` +
        'Isso inclui lançamentos com nomes de lojas e pessoas, investimentos, bens e dívidas, suas mensagens e os áudios do WhatsApp.',
    en: (hosted: boolean): string =>
        'To read your files and screenshots, answer questions and write summaries, Vera sends this data ' +
        `to an artificial intelligence model${hosted ? ' through a Vercel service' : ''}. ` +
        'This includes transactions with the names of stores and people, investments, assets and debts, your messages and WhatsApp audio.'
};

const HOSTED: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'A Vera exige que nada disso seja guardado pelo modelo nem usado para treinar. ' +
        'Se essa exigência não puder ser cumprida, nada é enviado ao modelo.',
    en:
        'Vera requires that none of this data be stored by the model or used for training. ' +
        'If this requirement cannot be met, nothing is sent to the model.'
};

const SELF_HOSTED: Readonly<Record<AppLocale, string>> = {
    'pt-BR': 'Nesta instalação, os dados vão para o modelo configurado no seu servidor. Confira as regras de privacidade dele.',
    en: 'This installation sends data to the model configured on your server. Check its privacy policy.'
};

const TURN_OFF: Readonly<Record<AppLocale, string>> = {
    'pt-BR': 'Você pode desligar quando quiser, em Dados e privacidade.',
    en: 'You can turn this permission off at any time in Data and privacy.'
};

export function aiNoticeOf(locale: AppLocale, mode: 'hosted' | 'self_hosted'): string {
    const hosted: boolean = mode === 'hosted';
    return [SCOPE[locale](hosted), hosted ? HOSTED[locale] : SELF_HOSTED[locale], TURN_OFF[locale]].join('\n\n');
}
