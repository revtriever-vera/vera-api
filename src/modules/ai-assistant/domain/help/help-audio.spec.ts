import { describe, expect, it } from 'vitest';
import { HELP_CATALOG } from './help-catalog';
import { helpCatalogFor } from './help-audio';
import { HELP_MAX_BODY_CHARS, HelpEntry } from './help.types';

function whatsappOf(catalog: readonly HelpEntry[]): HelpEntry | undefined {
    return catalog.find((entry: HelpEntry): boolean => entry.id === 'settings-whatsapp');
}

describe('helpCatalogFor', () => {
    it('com o áudio desligado devolve o catálogo de hoje, sem mudança', () => {
        expect(helpCatalogFor(HELP_CATALOG, false)).toBe(HELP_CATALOG);
    });

    it('com o áudio ligado, só a entrada do WhatsApp diz que dá para mandar áudio, com um exemplo falado', () => {
        const catalog: readonly HelpEntry[] = helpCatalogFor(HELP_CATALOG, true);
        const entry: HelpEntry | undefined = whatsappOf(catalog);

        expect(entry?.texts['pt-BR'].body).toContain('Pode mandar áudio também, como "gastei 80 no mercado"');
        expect(entry?.texts.en.body).toContain('voice note');
        expect(entry?.keywords).toContain('áudio');
        expect(entry?.texts['pt-BR'].steps).toEqual(whatsappOf(HELP_CATALOG)?.texts['pt-BR'].steps);
        expect((entry?.texts['pt-BR'].body.length ?? 0) <= HELP_MAX_BODY_CHARS).toBe(true);
        expect((entry?.texts.en.body.length ?? 0) <= HELP_MAX_BODY_CHARS).toBe(true);
        expect(catalog.filter((other: HelpEntry, index: number): boolean => other !== HELP_CATALOG[index])).toHaveLength(1);
    });
});
