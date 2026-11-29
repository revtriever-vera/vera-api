import { AppLocale } from '../../../shared/i18n/locale';

export type LinkTexts = {
    readonly welcome: string;
    readonly welcomeAudio: string;
    readonly noticesWelcome: string;
    readonly invalidCode: string;
    readonly phoneInUse: string;
    readonly unlinked: string;
};

const TEXTS: Readonly<Record<AppLocale, LinkTexts>> = {
    'pt-BR': {
        welcome:
            'Número confirmado. Exemplos do que você pode mandar: "quanto gastei este mês?" ou "como está minha carteira?". ' +
            'Pix e pagamentos a Vera não faz.',
        welcomeAudio:
            'Número confirmado. Exemplos do que você pode mandar: "quanto gastei este mês?" ou "como está minha carteira?". ' +
            'Pode mandar por áudio também, como "gastei 80 no mercado". Pix e pagamentos a Vera não faz.',
        noticesWelcome:
            'A Vera também te avisa por aqui do que importa na sua carteira e nos seus gastos. ' +
            'Para parar, toque em "Não avisar mais" ou mude em Configurações › Avisos.',
        invalidCode: 'Esse código não vale mais. Gere um novo em Configurações › WhatsApp.',
        phoneInUse: 'Este número já está vinculado a outra conta da Vera. Desvincule lá antes.',
        unlinked: 'Número desvinculado. A Vera não vai mais responder aqui. Para vincular de novo, use Configurações › WhatsApp.'
    },
    en: {
        welcome:
            'Number confirmed. Examples of what you can send: "how much did I spend this month?" or "how is my portfolio?". ' +
            'Vera does not make Pix transfers or payments.',
        welcomeAudio:
            'Number confirmed. Examples of what you can send: "how much did I spend this month?" or "how is my portfolio?". ' +
            'You can send a voice note too, like "I spent 80 at the supermarket". Vera does not make Pix transfers or payments.',
        noticesWelcome:
            'Vera also sends you notices here about what matters in your portfolio and spending. ' +
            'To stop, tap "Stop these notices" or change it in Settings › Notices.',
        invalidCode: 'This code is no longer valid. Generate a new one in Settings › WhatsApp.',
        phoneInUse: 'This number is already linked to another Vera account. Unlink it there first.',
        unlinked: 'Number unlinked. Vera will no longer reply here. To link again, use Settings › WhatsApp.'
    }
};

export function linkTextsFor(locale: AppLocale): LinkTexts {
    return TEXTS[locale];
}

export function welcomeTextOf(locale: AppLocale, noticesEnabled: boolean, audioOn: boolean): string {
    const texts: LinkTexts = linkTextsFor(locale);
    const base: string = audioOn ? texts.welcomeAudio : texts.welcome;
    return noticesEnabled ? `${base} ${texts.noticesWelcome}` : base;
}
