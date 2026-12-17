import { describe, expect, it, vi } from 'vitest';
import { Holding, PortfolioSnapshot } from '../../portfolio/services/portfolio-snapshot.service';
import { evolutionPointsOf } from '../domain/evolution-series';
import { CashOperationRow } from '../domain/evolution.types';
import { MonthlySnapshotEntry } from '../domain/portfolio-watch.types';
import { HistoryOperationRow } from '../domain/history-inputs';
import { HistoryRebuildView } from '../domain/history-rebuild.types';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';
import { PortfolioIncomeLedgerDomain } from '../domain/portfolio-income-ledger.domain';
import { PortfolioMonthlySnapshotDomain } from '../domain/portfolio-monthly-snapshot.domain';
import { EvolutionSourceData } from '../ports/evolution-source.port';
import { PortfolioEvolutionReaderService } from './portfolio-evolution-reader.service';

const NOW: Date = new Date('2026-11-28T15:00:00Z');
const CLASS_ID: string = '0199b5b8-1c2d-7000-8000-000000000021';

const OVERVIEW: PortfolioSnapshot = {
    baseCurrency: 'BRL',
    classes: [{ classId: CLASS_ID, systemKey: 'acoes_br', name: null, displayName: 'Ações', colorKey: 'c1', sortOrder: 1 }],
    holdings: [
        {
            kind: 'position',
            id: 'pos-1',
            assetId: 'petr4',
            classId: CLASS_ID,
            valueMinor: 11_000,
            nativeCurrency: 'BRL',
            missingQuote: false,
            missingRate: false,
            estimated: false,
            matured: false,
            isSample: false
        }
    ]
} as unknown as PortfolioSnapshot;

function buy(assetId: string, tradeDate: string): CashOperationRow {
    return {
        assetId,
        holderUserId: null,
        kind: 'buy',
        tradeDate,
        settlementDate: null,
        quantity: '1',
        grossMinor: 10_000,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true
    };
}

const QUANTITY: HistoryOperationRow = {
    assetId: 'petr4',
    holderUserId: null,
    kind: 'buy',
    tradeDate: '2019-11-05',
    lineNumber: 1,
    quantity: '1',
    unitPrice: '100',
    currency: 'BRL',
    countsForQuantity: true
} as HistoryOperationRow;

const DATA: EvolutionSourceData = {
    overview: OVERVIEW,
    positions: [{ id: 'pos-1', assetId: 'petr4', holderUserId: null, quantity: '1', averagePrice: '100', createdOn: '2026-11-01' }],
    quantityOperations: [QUANTITY],
    cashOperations: [buy('petr4', '2019-11-05'), buy('gone-asset', '2018-01-10')],
    titles: []
};

const IDLE: HistoryRebuildView = { status: 'idle', building: false, requestedAt: null, finishedAt: null, monthsWritten: 0 };

function readerOf(
    data: EvolutionSourceData,
    rebuild: HistoryRebuildView
): { reader: PortfolioEvolutionReaderService; markQueued: unknown } {
    const rebuilds = { view: vi.fn().mockResolvedValue(rebuild), markQueued: vi.fn() };
    const reader: PortfolioEvolutionReaderService = new PortfolioEvolutionReaderService(
        { load: vi.fn().mockResolvedValue(data), rates: vi.fn().mockResolvedValue(new Map()) },
        { history: vi.fn().mockResolvedValue(new Map()) } as unknown as PortfolioMonthlySnapshotDomain,
        rebuilds as unknown as PortfolioHistoryRebuildDomain,
        { datedPaidBetween: vi.fn().mockResolvedValue([]) } as unknown as PortfolioIncomeLedgerDomain
    );
    return { reader, markQueued: rebuilds.markQueued };
}

it('declarar saldo não altera o retorno nem a moeda do aporte da posição detalhada com preço manual', async () => {
    const detailed: Holding = { ...OVERVIEW.holdings[0]!, quantity: '1', unitPrice: '110', valueSource: 'manual' };
    const declared: Holding = { ...detailed, id: 'declared', quantity: null, unitPrice: null, valueMinor: 80_000, nativeCurrency: 'USD' };
    const overview: PortfolioSnapshot = { ...OVERVIEW, holdings: [detailed, declared] };
    const { reader } = readerOf({ ...DATA, overview, cashOperations: [], quantityOperations: [] }, IDLE);
    const loaded = await reader.load('2026-11-28');
    const series = await reader.seriesOf(loaded, '2026-11-28');

    expect(evolutionPointsOf(series.input)).toMatchObject([{ totalMinor: 11_000, contributionMinor: 10_000, appreciationMinor: 1000 }]);
    expect(series.sources.currencyByAsset.get('petr4')).toBe('BRL');
    expect(overview.holdings).toEqual([detailed, declared]);
});

describe('PortfolioEvolutionReaderService.preview', () => {
    it('conta as operações das posições da conta e dá o primeiro aporte sem preço; idle com posição é building, sem pedir nada', async () => {
        const { reader, markQueued } = readerOf(DATA, IDLE);

        expect(await reader.preview(NOW)).toEqual({
            status: 'building',
            baseCurrency: 'BRL',
            firstContribution: { month: '2019-11', totalMinor: 10_000 },
            operationCount: 1
        });
        expect(markQueued).not.toHaveBeenCalled();
    });

    it('com a reconstrução pronta responde ready', async () => {
        const { reader } = readerOf(DATA, { ...IDLE, status: 'ready' });

        expect((await reader.preview(NOW)).status).toBe('ready');
    });

    it('conta vazia responde empty, sem primeiro aporte', async () => {
        const { reader } = readerOf({ ...DATA, positions: [], cashOperations: [], overview: { ...OVERVIEW, holdings: [] } }, IDLE);

        expect(await reader.preview(NOW)).toEqual({ status: 'empty', baseCurrency: 'BRL', firstContribution: null, operationCount: 0 });
    });
});

function entryOf(month: string, currency: string, priceQuality: MonthlySnapshotEntry['priceQuality']): [string, MonthlySnapshotEntry[]] {
    return [
        month,
        [
            {
                assetId: 'petr4',
                holdingKind: 'position',
                classId: CLASS_ID,
                quantity: '1',
                price: '110',
                priceDate: null,
                valueMinor: 11_000,
                currency,
                source: 'live',
                priceQuality,
                notClosing: false
            }
        ]
    ];
}

describe('PortfolioEvolutionReaderService.monthlyTotals', () => {
    it('dá o total de cada mês com foto, a moeda da foto e se parte do total é estimada', async () => {
        const history: Map<string, MonthlySnapshotEntry[]> = new Map([
            entryOf('2026-09', 'BRL', 'exact'),
            entryOf('2026-10', 'USD', 'exact'),
            entryOf('2026-11', 'BRL', 'estimated')
        ]);
        const reader: PortfolioEvolutionReaderService = new PortfolioEvolutionReaderService(
            { load: vi.fn().mockResolvedValue(DATA), rates: vi.fn().mockResolvedValue(new Map()) },
            { history: vi.fn().mockResolvedValue(history) } as unknown as PortfolioMonthlySnapshotDomain,
            { view: vi.fn().mockResolvedValue(IDLE) } as unknown as PortfolioHistoryRebuildDomain,
            { datedPaidBetween: vi.fn().mockResolvedValue([]) } as unknown as PortfolioIncomeLedgerDomain
        );

        expect(await reader.monthlyTotals('2026-11-28')).toEqual({
            empty: false,
            months: [
                { month: '2026-09', totalMinor: 11_000, currency: 'BRL', estimated: false },
                { month: '2026-10', totalMinor: 11_000, currency: 'USD', estimated: false },
                { month: '2026-11', totalMinor: 11_000, currency: 'BRL', estimated: true }
            ]
        });
    });

    it('conta sem foto e sem carteira é vazia', async () => {
        const { reader } = readerOf({ ...DATA, positions: [], cashOperations: [], overview: { ...OVERVIEW, holdings: [] } }, IDLE);

        expect(await reader.monthlyTotals('2026-11-28')).toEqual({ empty: true, months: [] });
    });
});
