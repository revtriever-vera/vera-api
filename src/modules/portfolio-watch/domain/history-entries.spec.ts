import { describe, expect, it } from 'vitest';
import { monthsFromTo } from '../../../shared/utils/month.util';
import { closingDateOf, historyEntriesOf, historyMonthsOf } from './history-entries';
import { assetHistoriesOf, HistoryOperationRow, HistoryPositionRow, priceBookOf } from './history-inputs';
import { AssetHistory, DatedPrice, HistoryInput, HistoryPriceBook, TitleHistoryInput } from './history-rebuild.types';
import { MonthlySnapshotEntry } from './portfolio-watch.types';

const NO_PRICES: HistoryPriceBook = priceBookOf({ closes: new Map(), reports: new Map(), rates: new Map() });

function stock(overrides: Partial<AssetHistory> = {}): AssetHistory {
    return {
        assetId: 'petr4',
        classId: 'acoes',
        currency: 'BRL',
        market: 'B3',
        averagePrice: null,
        lines: [
            {
                quantity: '300',
                createdOn: '2026-11-28',
                operations: [
                    { kind: 'buy', tradeDate: '2025-02-10', lineNumber: 1, quantity: '200' },
                    { kind: 'buy', tradeDate: '2025-04-03', lineNumber: 1, quantity: '100' }
                ]
            }
        ],
        trades: [
            { tradeDate: '2025-02-10', unitPrice: '36.1' },
            { tradeDate: '2025-04-03', unitPrice: '38.37' }
        ],
        ...overrides
    };
}

function input(overrides: Partial<HistoryInput>): HistoryInput {
    return { months: ['2025-03', '2025-04', '2025-05'], baseCurrency: 'BRL', assets: [], titles: [], prices: NO_PRICES, ...overrides };
}

function entryOf(byMonth: Map<string, MonthlySnapshotEntry[]>, month: string, assetId: string): MonthlySnapshotEntry | undefined {
    return byMonth.get(month)?.find((entry: MonthlySnapshotEntry) => entry.assetId === assetId);
}

describe('meses reconstruídos', () => {
    it('a chave do mês é a abertura dele: o fechamento do último dia do mês anterior', () => {
        expect(closingDateOf('2026-11')).toBe('2026-10-31');
        expect(closingDateOf('2025-03')).toBe('2025-02-28');
        expect(historyMonthsOf('2025-02-10', '2025-05')).toEqual(['2025-03', '2025-04', '2025-05']);
        expect(historyMonthsOf(null, '2025-05')).toEqual([]);
    });

    it('ação sem relatório nem fonte usa o último preço da própria pessoa, como estimado, e as contas fecham ao centavo', () => {
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ assets: [stock()] }));

        expect(entryOf(byMonth, '2025-03', 'petr4')).toMatchObject({
            quantity: '200',
            price: '36.1',
            priceDate: '2025-02-10',
            valueMinor: 722_000,
            priceQuality: 'estimated',
            source: 'rebuilt',
            holdingKind: 'position',
            classId: 'acoes',
            notClosing: false
        });
        expect(entryOf(byMonth, '2025-05', 'petr4')).toMatchObject({ quantity: '300', price: '38.37', valueMinor: 1_151_100 });
    });

    it('desdobro e grupamento entre o preço da pessoa e o mês ajustam o preço estimado, sem valorização falsa no mês do evento', () => {
        const split: AssetHistory = stock({
            lines: [
                {
                    quantity: '150',
                    createdOn: '2026-11-28',
                    operations: [
                        { kind: 'buy', tradeDate: '2025-02-10', lineNumber: 1, quantity: '200' },
                        { kind: 'split', tradeDate: '2025-03-12', lineNumber: 1, quantity: '1.5' },
                        { kind: 'reverse_split', tradeDate: '2025-04-07', lineNumber: 1, quantity: '2' }
                    ]
                }
            ],
            trades: [{ tradeDate: '2025-02-10', unitPrice: '36.1' }]
        });
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ assets: [split] }));

        expect(entryOf(byMonth, '2025-03', 'petr4')).toMatchObject({ quantity: '200', price: '36.1', valueMinor: 722_000 });
        expect(entryOf(byMonth, '2025-04', 'petr4')).toMatchObject({ quantity: '300', price: '24.06666667', valueMinor: 722_000 });
        expect(entryOf(byMonth, '2025-05', 'petr4')).toMatchObject({
            quantity: '150',
            price: '48.13333333',
            priceDate: '2025-02-10',
            valueMinor: 722_000
        });
    });

    it('o fechamento da fonte vence a estimativa e o preço do relatório vence a fonte', () => {
        const closes: Map<string, Map<string, DatedPrice>> = new Map([
            ['petr4', new Map([['2025-03-31', { price: '40', priceDate: '2025-03-31' }]])]
        ]);
        const reports: Map<string, Map<string, DatedPrice>> = new Map([
            ['2025-05', new Map([['petr4', { price: '41.5', priceDate: '2025-04-30' }]])]
        ]);
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(
            input({ assets: [stock()], prices: priceBookOf({ closes, reports, rates: new Map() }) })
        );

        expect(entryOf(byMonth, '2025-04', 'petr4')).toMatchObject({
            price: '40',
            priceQuality: 'exact',
            source: 'rebuilt',
            valueMinor: 800_000
        });
        expect(entryOf(byMonth, '2025-05', 'petr4')).toMatchObject({
            price: '41.5',
            priceQuality: 'exact',
            source: 'report',
            valueMinor: 1_245_000
        });
    });

    it('sem nenhum preço da pessoa usa o preço médio da posição como estimado', () => {
        const manual: AssetHistory = stock({
            averagePrice: '30',
            trades: [],
            lines: [{ quantity: '10', createdOn: '2025-03-15', operations: [] }]
        });
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ assets: [manual] }));

        expect(byMonth.has('2025-03')).toBe(false);
        expect(entryOf(byMonth, '2025-04', 'petr4')).toMatchObject({
            quantity: '10',
            price: '30',
            priceQuality: 'estimated',
            valueMinor: 30_000
        });
    });

    it('exterior e cripto ficam sem preço e fora do valor, mesmo com compra da pessoa', () => {
        const coin: AssetHistory = stock({ assetId: 'bitcoin', market: 'CRYPTO', currency: 'USD' });
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ assets: [coin] }));

        expect(entryOf(byMonth, '2025-03', 'bitcoin')).toMatchObject({
            priceQuality: 'missing',
            valueMinor: 0,
            price: null,
            priceDate: null
        });
    });

    it('converte pela PTAX da data e marca sem preço quando a cotação do dólar falta', () => {
        const dollar: AssetHistory = stock({
            assetId: 'voo',
            market: 'B3',
            currency: 'USD',
            trades: [{ tradeDate: '2025-02-10', unitPrice: '10.01' }]
        });
        const rates: Map<string, Map<string, string>> = new Map([['USD', new Map([['2025-02-28', '5.8']])]]);
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(
            input({ assets: [dollar], prices: priceBookOf({ closes: new Map(), reports: new Map(), rates }) })
        );

        expect(entryOf(byMonth, '2025-03', 'voo')).toMatchObject({ valueMinor: 1_161_160, currency: 'BRL', priceQuality: 'estimated' });
        expect(entryOf(byMonth, '2025-04', 'voo')).toMatchObject({ valueMinor: 0, priceQuality: 'missing' });
    });

    it('renda fixa entra só nos meses em que estava aplicada, exata ou estimada como veio da curva', () => {
        const title: TitleHistoryInput = {
            titleId: 'cdb',
            classId: 'rf',
            currency: 'BRL',
            valuations: new Map([
                ['2025-03-31', { valueMinor: 1_001_000, estimated: false }],
                ['2025-04-30', { valueMinor: 1_010_000, estimated: true }]
            ])
        };
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ titles: [title] }));

        expect(byMonth.has('2025-03')).toBe(false);
        expect(entryOf(byMonth, '2025-04', 'cdb')).toMatchObject({
            holdingKind: 'fixed_income',
            quantity: null,
            valueMinor: 1_001_000,
            priceQuality: 'exact'
        });
        expect(entryOf(byMonth, '2025-05', 'cdb')).toMatchObject({ valueMinor: 1_010_000, priceQuality: 'estimated' });
    });

    it('a quantidade zero que não fecha entra com valor zero e sem contar como sem preço', () => {
        const broken: AssetHistory = stock({
            lines: [
                {
                    quantity: '0',
                    createdOn: '2026-11-28',
                    operations: [{ kind: 'sell', tradeDate: '2025-03-10', lineNumber: 1, quantity: '5' }]
                }
            ]
        });
        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(input({ assets: [broken] }));

        expect(entryOf(byMonth, '2025-04', 'petr4')).toMatchObject({
            quantity: '0',
            valueMinor: 0,
            notClosing: true,
            priceQuality: 'exact'
        });
    });

    it('7 anos de operações em 30 ativos reconstroem em bem menos de 2 minutos', () => {
        const months: string[] = monthsFromTo('2019-11', '2026-10');
        const positions: HistoryPositionRow[] = [];
        const operations: HistoryOperationRow[] = Array.from(
            { length: 30 * months.length },
            (_unused: unknown, index: number): HistoryOperationRow => ({
                assetId: `a${String(Math.floor(index / months.length))}`,
                holderUserId: null,
                kind: 'buy',
                tradeDate: `${months[index % months.length] ?? ''}-10`,
                lineNumber: 1,
                quantity: '1',
                unitPrice: '10',
                countsForQuantity: true
            })
        );
        for (let asset: number = 0; asset < 30; asset += 1) {
            positions.push({
                id: `p${String(asset)}`,
                assetId: `a${String(asset)}`,
                holderUserId: null,
                quantity: '84',
                averagePrice: null,
                createdOn: '2026-11-28'
            });
        }
        const assets: AssetHistory[] = assetHistoriesOf(
            positions,
            operations,
            new Map(
                positions.map((position: HistoryPositionRow) => [position.assetId, { id: position.assetId, currency: 'BRL', market: 'B3' }])
            ),
            new Map()
        );
        const startedAt: number = performance.now();

        const byMonth: Map<string, MonthlySnapshotEntry[]> = historyEntriesOf(
            input({ months: historyMonthsOf('2019-11-10', '2026-11'), assets })
        );

        expect(performance.now() - startedAt).toBeLessThan(120_000);
        expect(byMonth.size).toBe(84);
        expect(byMonth.get('2026-11')?.every((entry: MonthlySnapshotEntry) => entry.quantity === '84')).toBe(true);
    });
});
