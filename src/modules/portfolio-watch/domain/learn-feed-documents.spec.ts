import { describe, expect, it } from 'vitest';
import type { PublicDocumentView } from '../../market-documents/services/market-documents-reader.service';
import { assetsMatching, foldedText, heldDocumentOf } from './learn-feed-documents';
import { HeldAsset } from './portfolio-changes.types';

const HELD: Map<string, HeldAsset> = new Map<string, HeldAsset>([
    ['a1', { assetId: 'a1', symbol: 'PETR4', weightBps: 6000 }],
    ['a2', { assetId: 'a2', symbol: 'HGLG11', weightBps: 4000 }]
]);
const NAMES: Map<string, string> = new Map<string, string>([
    ['a1', 'Petróleo Brasileiro'],
    ['a2', 'CSHG Logística']
]);

function view(overrides: Partial<PublicDocumentView> = {}): PublicDocumentView {
    return {
        id: 'd1',
        source: 'cvm_ipe',
        category: 'relevant_fact',
        title: 'Fato relevante',
        publishedAt: new Date('2026-11-20T10:00:00Z'),
        url: 'https://www.rad.cvm.gov.br/x',
        assetIds: ['a2', 'a1'],
        summary: null,
        ...overrides
    };
}

describe('learn feed documents', () => {
    it('folds case and accents', () => {
        expect(foldedText('  Logística ')).toBe('logistica');
    });

    it('matches the search with the ticker or the name of the assets held', () => {
        expect(assetsMatching(HELD, NAMES, 'petr')).toEqual(['a1']);
        expect(assetsMatching(HELD, NAMES, 'LOGISTICA')).toEqual(['a2']);
        expect(assetsMatching(HELD, NAMES, 'vale')).toEqual([]);
    });

    it('cards the document on the heaviest asset, with the logo, the name and the full timestamp', () => {
        const item = heldDocumentOf(view(), {
            held: HELD,
            names: NAMES,
            logos: new Map([['a1', 'https://icons.brapi.dev/icons/PETR4.svg']]),
            locale: 'pt-BR'
        });

        expect(item).toEqual({
            id: 'd1',
            date: '2026-11-20T10:00:00.000Z',
            assetId: 'a1',
            symbol: 'PETR4',
            assetName: 'Petróleo Brasileiro',
            logoUrl: 'https://icons.brapi.dev/icons/PETR4.svg',
            kind: null,
            category: 'relevant_fact',
            title: 'Fato relevante',
            summary: 'Resumo indisponível',
            summaryAvailable: false,
            weightLine: 'PETR4 é 60% da sua carteira.',
            documentUrl: 'https://www.rad.cvm.gov.br/x',
            source: 'cvm_ipe'
        });
    });

    it('drops a document of no asset held and keeps the summary when there is one', () => {
        const context = { held: HELD, names: NAMES, logos: new Map<string, string>(), locale: 'en' as const };

        expect(heldDocumentOf(view({ assetIds: ['zz'] }), context)).toBeNull();
        expect(
            heldDocumentOf(view({ summary: { text: 'Lucro subiu.', kind: 'result', relevance: 2, locale: 'en' } }), context)
        ).toMatchObject({
            summary: 'Lucro subiu.',
            summaryAvailable: true,
            kind: 'result',
            weightLine: 'PETR4 is 60% of your portfolio.'
        });
    });
});
