import { AppLocale } from '../../../../shared/i18n/locale';
import { HELP_CATALOG, UNIFIED_HELP_CATALOG } from './help-catalog';
import { HelpEntry, HelpText } from './help.types';

const WHATSAPP_ENTRY_ID: string = 'settings-whatsapp';
const AUDIO_KEYWORDS: readonly string[] = ['áudio', 'audio', 'voz', 'voice note', 'mensagem de voz'];

const AUDIO_BODIES: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Vincule o seu número para perguntar sobre carteira e gastos, marcar reuniões e criar lembretes por mensagem. Pode mandar áudio também, como "gastei 80 no mercado": a Vera responde como se você tivesse escrito. A Vera só responde ao número que mandar o código. Pix e pagamentos ficam de fora: ela não move dinheiro. Um gasto dito na conversa só é lançado depois de você confirmar. É do Premium.',
    en: 'Link your number to ask about portfolio and spending, schedule meetings and create reminders by message. You can send a voice note too, like "I spent 80 at the supermarket": Vera answers as if you had typed it. Vera only answers the number that sends the code. Pix and payments are out: it does not move money. An expense you mention is only recorded after you confirm it. It is a Premium feature.'
};

function withAudio(entry: HelpEntry): HelpEntry {
    const texts: Record<AppLocale, HelpText> = {
        'pt-BR': { ...entry.texts['pt-BR'], body: AUDIO_BODIES['pt-BR'] },
        en: { ...entry.texts.en, body: AUDIO_BODIES.en }
    };
    return { ...entry, texts, keywords: [...entry.keywords, ...AUDIO_KEYWORDS] };
}

export function helpCatalogFor(unified: boolean, audioOn: boolean): readonly HelpEntry[] {
    const catalog: readonly HelpEntry[] = unified ? UNIFIED_HELP_CATALOG : HELP_CATALOG;
    if (!audioOn) {
        return catalog;
    }
    return catalog.map((entry: HelpEntry): HelpEntry => (entry.id === WHATSAPP_ENTRY_ID ? withAudio(entry) : entry));
}
