import { describe, expect, it } from 'vitest';
import {
    NOTICE_TEMPLATE_KEY,
    REMINDER_TEMPLATE_KEY,
    SUMMARY_TEMPLATE_KEY,
    TEMPLATE_CATALOG,
    catalogDefinitions,
    currentTemplateName,
    placeholdersOf,
    remoteNameOf,
    versionOf
} from './template-catalog';

describe('template-catalog', () => {
    it('declara o lembrete e, só com os avisos ligados, o aviso e o resumo, em pt_BR e en, todos de utilidade', () => {
        const closed = catalogDefinitions({ notices: false });
        const open = catalogDefinitions({ notices: true });
        const keys: string[] = open.map((definition) => `${definition.name}:${definition.language}`);

        expect(TEMPLATE_CATALOG.map((entry) => entry.key)).toEqual([REMINDER_TEMPLATE_KEY, NOTICE_TEMPLATE_KEY, SUMMARY_TEMPLATE_KEY]);
        expect(closed.map((definition) => `${definition.name}:${definition.language}`)).toEqual([
            'vera_lembrete_v3:pt_BR',
            'vera_lembrete_v3:en'
        ]);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys).toEqual(expect.arrayContaining(['vera_aviso:pt_BR', 'vera_aviso:en', 'vera_resumo:pt_BR', 'vera_resumo:en']));
        expect(new Set(open.map((definition) => definition.category))).toEqual(new Set(['UTILITY']));
    });

    it('cada texto tem o mesmo número de placeholders dos exemplos, e nenhum exemplo quebra linha', () => {
        for (const definition of catalogDefinitions({ notices: true })) {
            expect(placeholdersOf(definition.body)).toBe(definition.examples.length);
            expect(definition.examples.join('')).not.toMatch(/\n| {5}/);
        }
    });

    it('nenhum texto começa ou termina numa variável, que a Meta recusa (subcódigo 2388299)', () => {
        for (const definition of catalogDefinitions({ notices: true })) {
            expect(definition.body.trim()).not.toMatch(/^\{\{\d+\}\}|\{\{\d+\}\}[\s.!?]*$/);
        }
    });

    it('declara os botões de resposta rápida: três no lembrete, dois no aviso e no resumo, até 25 caracteres', () => {
        const byName: Map<string, number> = new Map([
            ['vera_lembrete_v3', 3],
            ['vera_aviso', 2],
            ['vera_resumo', 2]
        ]);
        for (const definition of catalogDefinitions({ notices: true })) {
            expect(definition.quickReplies).toHaveLength(byName.get(definition.name) ?? 0);
            expect(definition.quickReplies.every((reply: string): boolean => reply.length <= 25)).toBe(true);
        }
    });

    it('versiona o nome: a 1 é o nome limpo, as seguintes ganham sufixo', () => {
        expect(remoteNameOf('vera_lembrete', 1)).toBe('vera_lembrete');
        expect(remoteNameOf('vera_lembrete', 2)).toBe('vera_lembrete_v2');
        expect(versionOf('vera_lembrete')).toBe(1);
        expect(versionOf('desconhecido')).toBe(1);
    });

    it('resolve o nome atual pela chave', () => {
        expect(currentTemplateName(REMINDER_TEMPLATE_KEY)).toBe('vera_lembrete_v3');
        expect(currentTemplateName(NOTICE_TEMPLATE_KEY)).toBe('vera_aviso');
        expect(currentTemplateName('outro')).toBeNull();
    });
});
