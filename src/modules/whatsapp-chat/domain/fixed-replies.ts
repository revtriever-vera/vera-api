import { isGatewayPrivacyRefusal } from '../../../core/llm/llm.errors';
import { AppLocale } from '../../../shared/i18n/locale';

export type ChatTexts = {
    readonly unlinked: string;
    readonly unsupported: string;
    readonly help: string;
    readonly premiumEnded: string;
    readonly noConsent: string;
    readonly unifiedNoConsent: string;
    readonly limited: string;
    readonly expiredConfirmation: string;
    readonly unavailable: string;
    readonly privacyUnavailable: string;
    readonly done: string;
    readonly canceled: string;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    readonly remindersUnavailable: string;
};

const TEXTS: Readonly<Record<AppLocale, ChatTexts>> = {
    'pt-BR': {
        unlinked: 'Este número não está vinculado a uma conta da Vera. Vincule em Configurações › WhatsApp.',
        unsupported: 'Por enquanto a Vera lê só texto.',
        help: 'Pergunte sobre a carteira ou os gastos, peça para marcar uma reunião ou criar um lembrete.',
        premiumEnded: 'O Premium desta conta terminou. A Vera parou de responder por aqui.',
        noConsent:
            'Para responder perguntas, a Vera precisa da sua permissão para enviar totais agregados a um modelo de linguagem, ' +
            'por um serviço da Vercel. Ligue em Configurações › Dados e privacidade.',
        unifiedNoConsent:
            'A Vera precisa da sua permissão para enviar perguntas e áudios ao modelo de linguagem. ' +
            'Ligue em Configurações › Dados e privacidade.',
        limited: 'Muitas perguntas seguidas. Tente de novo em alguns minutos.',
        expiredConfirmation: 'Essa confirmação venceu. Peça de novo.',
        privacyUnavailable: 'Nenhum modelo disponível atende às regras de privacidade da Vera. Essa chamada ao modelo não usou sua cota.',
        unavailable: 'A Vera não conseguiu responder agora. Tente de novo em alguns minutos.',
        done: 'Feito.',
        canceled: 'Cancelado.',
        confirmLabel: 'Confirmar',
        cancelLabel: 'Cancelar',
        remindersUnavailable: 'Os lembretes ainda não estão disponíveis por aqui.'
    },
    en: {
        unlinked: 'This number is not linked to a Vera account. Link it in Settings › WhatsApp.',
        unsupported: 'For now Vera reads text only.',
        help: 'Ask about your portfolio or spending, or ask me to book a meeting or create a reminder.',
        premiumEnded: 'Premium on this account has ended. Vera stopped answering here.',
        noConsent:
            'To answer questions, Vera needs your permission to send aggregated totals to a language model, ' +
            'through a Vercel service. Turn it on in Settings › Data and privacy.',
        unifiedNoConsent:
            'Vera needs your permission to send questions and audio to the language model. Turn it on in Settings › Data and privacy.',
        limited: 'Too many questions in a row. Try again in a few minutes.',
        expiredConfirmation: 'That confirmation expired. Ask again.',
        privacyUnavailable: 'No available model meets Vera’s privacy requirements. This model call did not use your allowance.',
        unavailable: 'Vera could not answer right now. Try again in a few minutes.',
        done: 'Done.',
        canceled: 'Canceled.',
        confirmLabel: 'Confirm',
        cancelLabel: 'Cancel',
        remindersUnavailable: 'Reminders are not available here yet.'
    }
};

export type AudioTexts = {
    readonly unsupported: string;
    readonly help: string;
    readonly unclear: string;
    readonly untranscribable: string;
};

const AUDIO_TEXTS: Readonly<Record<AppLocale, AudioTexts>> = {
    'pt-BR': {
        unsupported: 'Por enquanto a Vera lê texto e áudio.',
        help:
            'Pergunte sobre a carteira ou os gastos, peça para marcar uma reunião ou criar um lembrete. ' +
            'Pode mandar por áudio também, como "gastei 80 no mercado".',
        unclear: 'Não entendi o áudio. Pode repetir ou escrever?',
        untranscribable: 'Esta instalação não transcreve áudio. Mande por texto.'
    },
    en: {
        unsupported: 'For now Vera reads text and voice notes.',
        help:
            'Ask about your portfolio or spending, or ask me to book a meeting or create a reminder. ' +
            'You can send a voice note too, like "I spent 80 at the supermarket".',
        unclear: 'I could not understand the voice note. Can you say it again or type it?',
        untranscribable: 'This installation does not transcribe voice notes. Please type it.'
    }
};

export function audioTextsFor(locale: AppLocale): AudioTexts {
    return AUDIO_TEXTS[locale];
}

export function invitingTextsFor(locale: AppLocale, audioOn: boolean): Pick<ChatTexts, 'unsupported' | 'help'> {
    const source: Pick<ChatTexts, 'unsupported' | 'help'> = audioOn ? AUDIO_TEXTS[locale] : TEXTS[locale];
    return { unsupported: source.unsupported, help: source.help };
}

const SECONDS_PER_MINUTE: number = 60;

export function tooLongText(locale: AppLocale, maxSeconds: number): string {
    const minutes: number = Math.max(1, Math.floor(maxSeconds / SECONDS_PER_MINUTE));
    if (locale === 'en') {
        return `Send voice notes of up to ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    }
    return `Mande áudios de até ${String(minutes)} ${minutes === 1 ? 'minuto' : 'minutos'}.`;
}

export function noConsentText(locale: AppLocale, unified: boolean): string {
    return unified ? TEXTS[locale].unifiedNoConsent : TEXTS[locale].noConsent;
}

export function modelFailureText(locale: AppLocale, error: unknown): string {
    return isGatewayPrivacyRefusal(error) ? TEXTS[locale].privacyUnavailable : TEXTS[locale].unavailable;
}

export function chatTextsFor(locale: AppLocale): ChatTexts {
    return TEXTS[locale];
}

export function pausedText(locale: AppLocale, month: string): string {
    return locale === 'en'
        ? `Monthly quota used up. Vera will answer again on ${month} 1.`
        : `Cota do mês esgotada. A Vera volta a responder em 1º de ${month}.`;
}
