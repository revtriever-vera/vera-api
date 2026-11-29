import { TemplateDefinition, TemplateLanguage } from './whatsapp.types';

export const REMINDER_TEMPLATE_KEY: string = 'vera_lembrete';
export const NOTICE_TEMPLATE_KEY: string = 'vera_aviso';
export const SUMMARY_TEMPLATE_KEY: string = 'vera_resumo';
export const TEMPLATE_LANGUAGES: readonly TemplateLanguage[] = ['pt_BR', 'en'];

export type CatalogGates = { readonly notices: boolean };

type CatalogEntry = {
    readonly key: string;
    readonly version: number;
    readonly gate: keyof CatalogGates | null;
    readonly bodies: Readonly<Record<TemplateLanguage, string>>;
    readonly examples: Readonly<Record<TemplateLanguage, readonly string[]>>;
    readonly quickReplies: Readonly<Record<TemplateLanguage, readonly string[]>>;
};

export const TEMPLATE_CATALOG: readonly CatalogEntry[] = [
    {
        key: REMINDER_TEMPLATE_KEY,
        version: 3,
        gate: null,
        bodies: {
            pt_BR: 'Você pediu para a Vera te lembrar: {{1}}. Toque num botão para responder.',
            en: 'You asked Vera to remind you: {{1}}. Tap a button to reply.'
        },
        examples: { pt_BR: ['Pagar a fatura do cartao'], en: ['Pay the card bill'] },
        quickReplies: { pt_BR: ['Feito', 'Adiar 1h', 'Amanhã'], en: ['Done', 'Snooze 1h', 'Tomorrow'] }
    },
    {
        key: NOTICE_TEMPLATE_KEY,
        version: 1,
        gate: 'notices',
        bodies: { pt_BR: 'Aviso da Vera: {{1}} Toque num botão para responder.', en: 'Vera notice: {{1}} Tap a button to reply.' },
        examples: { pt_BR: ['Amanhã vence Conta de luz: R$ 189,90.'], en: ['Electricity bill is due tomorrow: R$ 189.90.'] },
        quickReplies: { pt_BR: ['Ver detalhes', 'Não avisar mais'], en: ['See details', 'Stop these notices'] }
    },
    {
        key: SUMMARY_TEMPLATE_KEY,
        version: 1,
        gate: 'notices',
        bodies: {
            pt_BR: 'Seu resumo da semana na Vera: {{1}} Toque num botão para ver mais.',
            en: 'Your week on Vera: {{1}} Tap a button to see more.'
        },
        examples: { pt_BR: ['2 proventos e 3 contas a pagar nesta semana.'], en: ['2 dividends and 3 bills to pay this week.'] },
        quickReplies: { pt_BR: ['Ver resumo', 'Pausar resumos'], en: ['See summary', 'Pause summaries'] }
    }
];

export function remoteNameOf(key: string, version: number): string {
    return version <= 1 ? key : `${key}_v${String(version)}`;
}

export function placeholdersOf(body: string): number {
    return new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;
}

export function catalogDefinitions(gates: CatalogGates): TemplateDefinition[] {
    const open: CatalogEntry[] = TEMPLATE_CATALOG.filter((entry: CatalogEntry): boolean => entry.gate === null || gates[entry.gate]);
    return open.flatMap((entry: CatalogEntry): TemplateDefinition[] =>
        TEMPLATE_LANGUAGES.map((language: TemplateLanguage): TemplateDefinition => ({
            name: remoteNameOf(entry.key, entry.version),
            language,
            category: 'UTILITY',
            body: entry.bodies[language],
            examples: entry.examples[language],
            quickReplies: entry.quickReplies[language]
        }))
    );
}

export function versionOf(name: string): number {
    const entry: CatalogEntry | undefined = TEMPLATE_CATALOG.find(
        (candidate: CatalogEntry): boolean => remoteNameOf(candidate.key, candidate.version) === name
    );
    return entry?.version ?? 1;
}

export function currentTemplateName(key: string): string | null {
    const entry: CatalogEntry | undefined = TEMPLATE_CATALOG.find((candidate: CatalogEntry): boolean => candidate.key === key);
    return entry === undefined ? null : remoteNameOf(entry.key, entry.version);
}
