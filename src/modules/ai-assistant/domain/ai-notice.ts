import type { AppLocale } from '../../../shared/i18n/locale';

export const AI_NOTICE_VERSION: number = 1;
export const UNIFIED_NOTICE_VERSION: number = 2;

const SCOPE: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Para ler arquivos e prints, responder perguntas e fazer resumos, a Vera pode enviar ao modelo de linguagem seus arquivos, ' +
        'imagens, lançamentos com descrições, totais, mensagens, trechos da conversa e áudios do WhatsApp. ' +
        'A permissão vale para toda a conta, inclusive para perguntas de ajuda. Você pode desligá-la em Dados e privacidade.',
    en:
        'To read files and screenshots, answer questions and write summaries, Vera may send your files, images, transactions with ' +
        'descriptions, totals, messages, recent conversation and WhatsApp audio to a language model. ' +
        'This permission covers the whole account, including help questions. You can turn it off in Data and privacy.'
};

const HOSTED: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'A Vera exige da Vercel que o provedor não guarde esse conteúdo nem o use para treinar modelos. ' +
        'Se nenhum provedor atender a essas condições, o pedido falha sem usar sua cota.',
    en:
        'Vera requires Vercel to use a provider that does not retain this content or use it to train models. ' +
        'If no provider meets these requirements, the request fails without using your allowance.'
};

const SELF_HOSTED: Readonly<Record<AppLocale, string>> = {
    'pt-BR': 'Nesta instalação, os dados vão para o modelo configurado no seu servidor. Confira as regras de privacidade dele.',
    en: 'This installation sends data to the model configured on your server. Check its privacy policy.'
};

export function aiNoticeOf(locale: AppLocale, mode: 'hosted' | 'self_hosted'): string {
    return `${SCOPE[locale]} ${mode === 'self_hosted' ? SELF_HOSTED[locale] : HOSTED[locale]}`;
}
