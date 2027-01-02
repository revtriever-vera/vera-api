import { describe, expect, it } from 'vitest';
import { FORBIDDEN_VOICE_TERMS } from '../../../../../test/support/voice-of-vera';
import { APP_LOCALES, AppLocale } from '../../../../shared/i18n/locale';
import { HELP_CATALOG, HELP_ROUTES, UNIFIED_HELP_CATALOG } from './help-catalog';
import { HELP_MAX_BODY_CHARS, HelpEntry, HelpText } from './help.types';

const ROUTE: RegExp = /^\/[a-z0-9]+(?:[-/][a-z0-9]+)*$|^\/$/;
const MAX_TITLE_CHARS: number = 60;
const MAX_STEP_CHARS: number = 120;

interface Case {
    readonly entry: HelpEntry;
    readonly locale: AppLocale;
    readonly text: HelpText;
}

const CHANGED: readonly HelpEntry[] = UNIFIED_HELP_CATALOG.filter((entry, index) => entry !== HELP_CATALOG[index]);
const CASES: readonly Case[] = [...HELP_CATALOG, ...CHANGED].flatMap((entry: HelpEntry): Case[] =>
    APP_LOCALES.map((locale: AppLocale): Case => ({ entry, locale, text: entry.texts[locale] }))
);

const SCREEN_NAMES: Readonly<Record<AppLocale, readonly string[]>> = {
    'pt-BR': HELP_CATALOG.flatMap((entry: HelpEntry): string[] => (entry.screen === undefined ? [] : [entry.screen.label['pt-BR']])),
    en: HELP_CATALOG.flatMap((entry: HelpEntry): string[] => (entry.screen === undefined ? [] : [entry.screen.label.en]))
};

function withoutScreenNames(text: string, locale: AppLocale): string {
    return SCREEN_NAMES[locale].reduce((rest: string, name: string): string => rest.replaceAll(name, ''), text);
}

function textsOf(item: Case): readonly string[] {
    return [item.text.title, item.text.body, ...(item.text.steps ?? []), item.entry.screen?.label[item.locale] ?? ''].map(
        (text: string): string => withoutScreenNames(text, item.locale)
    );
}

describe('HELP_CATALOG', () => {
    it('só muda as entradas que explicam a permissão da conta com a versão 2', () => {
        expect(CHANGED.map((entry) => entry.id).sort()).toEqual([
            'ask-vera',
            'portfolio-import-operations',
            'send-permission',
            'settings-privacy',
            'summaries'
        ]);
    });

    it('distingue permissão da conta e confirmação por arquivo sem mudar a revisão das operações', () => {
        const original = HELP_CATALOG.find((entry) => entry.id === 'portfolio-import-operations')?.texts;
        const unified = UNIFIED_HELP_CATALOG.find((entry) => entry.id === 'portfolio-import-operations')?.texts;
        expect(original?.['pt-BR'].body).toContain('com sua confirmação');
        expect(original?.en.body).toContain('with your confirmation');
        expect(unified?.['pt-BR'].body).toContain('permissão da conta');
        expect(unified?.en.body).toContain('account’s permission');
        expect(unified?.['pt-BR'].steps?.at(-1)).toContain('antes de gravar');
        expect(unified?.en.steps?.at(-1)).toContain('before saving');
        for (const locale of APP_LOCALES) {
            expect(JSON.stringify(unified?.[locale])).not.toMatch(/confirm/i);
        }
    });

    it('inclui a transcrição na permissão da conta nos dois idiomas', () => {
        const texts = UNIFIED_HELP_CATALOG.find((entry) => entry.id === 'send-permission')?.texts;
        expect(texts?.en.body).toContain('transcribe WhatsApp audio');
        expect(texts?.['pt-BR'].body).toContain('transcrever áudios do WhatsApp');
    });

    it('cobre a primeira leva de assuntos', () => {
        const ids: ReadonlySet<string> = new Set(HELP_CATALOG.map((entry: HelpEntry): string => entry.id));
        for (const id of [
            'net-worth',
            'net-worth-items',
            'portfolio-overview',
            'portfolio-assets',
            'portfolio-targets',
            'portfolio-contribution',
            'portfolio-goals',
            'spending-summary',
            'spending-transactions',
            'spending-recurring',
            'spending-cuts',
            'savings-goal',
            'categories-and-rules',
            'import-statement',
            'connect-bank',
            'fixed-income-maturities',
            'settings',
            'settings-plan',
            'settings-integrations',
            'settings-people',
            'settings-whatsapp',
            'settings-calendar',
            'settings-preferences',
            'settings-privacy',
            'export-account',
            'delete-account',
            'plan-free',
            'plan-premium',
            'premium-quota',
            'summaries',
            'send-permission',
            'ask-vera',
            'self-hosting',
            'vera-limits'
        ]) {
            expect(ids.has(id), id).toBe(true);
        }
    });

    it('tem id único', () => {
        const ids: string[] = HELP_CATALOG.map((entry: HelpEntry): string => entry.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('tem rota bem formada, presente em HELP_ROUTES, e rótulo nos dois idiomas', () => {
        for (const { entry, locale } of CASES) {
            if (entry.screen === undefined) {
                continue;
            }
            expect(entry.screen.path, entry.id).toMatch(ROUTE);
            expect(HELP_ROUTES.has(entry.screen.path), entry.id).toBe(true);
            expect(entry.screen.label[locale].length, `${entry.id} ${locale}`).toBeGreaterThan(0);
        }
        expect(HELP_ROUTES.size).toBeGreaterThan(0);
    });

    it('tem todo texto nos dois idiomas, dentro do tamanho máximo', () => {
        for (const { entry, locale, text } of CASES) {
            expect(text.title.length, `${entry.id} ${locale} title`).toBeGreaterThan(0);
            expect(text.title.length, `${entry.id} ${locale} title`).toBeLessThanOrEqual(MAX_TITLE_CHARS);
            expect(text.body.length, `${entry.id} ${locale} body`).toBeGreaterThan(0);
            expect(text.body.length, `${entry.id} ${locale} body`).toBeLessThanOrEqual(HELP_MAX_BODY_CHARS);
            expect(
                Math.max(0, ...(text.steps ?? []).map((step: string): number => step.length)),
                `${entry.id} ${locale} step`
            ).toBeLessThanOrEqual(MAX_STEP_CHARS);
        }
    });

    it('tem os mesmos passos nos dois idiomas', () => {
        for (const entry of HELP_CATALOG) {
            expect(entry.texts['pt-BR'].steps?.length, entry.id).toBe(entry.texts.en.steps?.length);
        }
    });

    it('não usa termo proibido do tom de voz nem exclamação, fora o nome de uma tela do app', () => {
        const offenders: string[] = CASES.flatMap((item: Case): string[] =>
            textsOf(item)
                .filter((text: string): boolean => FORBIDDEN_VOICE_TERMS[item.locale].test(text))
                .map((text: string): string => `${item.entry.id} ${item.locale}: ${text}`)
        );
        expect(offenders).toEqual([]);
    });

    it('tem palavras-chave em cada entrada', () => {
        for (const entry of HELP_CATALOG) {
            expect(entry.keywords.length, entry.id).toBeGreaterThan(0);
        }
    });

    it('não cita Pluggy nem Malvo em nenhuma entrada, e connect-bank avisa que é só leitura e cita Celcoin nos dois idiomas', () => {
        const forbidden: RegExp = /pluggy|malvo/i;
        const offenders: string[] = HELP_CATALOG.flatMap((entry: HelpEntry): string[] => {
            const values: string[] = [
                ...entry.keywords,
                ...entry.synonyms,
                ...APP_LOCALES.flatMap((locale: AppLocale): string[] => [
                    entry.texts[locale].title,
                    entry.texts[locale].body,
                    ...(entry.texts[locale].steps ?? []),
                    entry.screen?.label[locale] ?? ''
                ])
            ];
            return values.filter((value: string): boolean => forbidden.test(value)).map((value: string): string => `${entry.id}: ${value}`);
        });

        expect(offenders).toEqual([]);
        const connectBank: HelpEntry | undefined = HELP_CATALOG.find((entry: HelpEntry): boolean => entry.id === 'connect-bank');
        expect(connectBank?.minRole).toBe('editor');
        expect(connectBank?.texts['pt-BR'].body).toContain('só leitura');
        expect(connectBank?.texts['pt-BR'].body).toContain('Celcoin');
        expect(connectBank?.texts.en.body).toContain('read-only');
        expect(connectBank?.texts.en.body).toContain('Celcoin');
    });
});
