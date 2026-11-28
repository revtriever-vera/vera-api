import { describe, expect, it } from 'vitest';
import { byStop, incomesOf, manualFlowsOf, PositionFlowSources, ratePairsOf, titleFlowsOf, tradeFlowsOf } from './evolution-flows';
import { classIdsOf, evolutionPointsOf } from './evolution-series';
import { classResolverOf, maturedTitlesOf, monthStopsOf, TodayHolding, todayStopOf } from './evolution-stops';
import { firstContributionOf, periodOf, rankingOf, windowOf } from './evolution-summary';
import {
    CashOperationRow,
    EvolutionFlow,
    EvolutionPoint,
    EvolutionStop,
    EvolutionTitleRow,
    RateLookup,
    SeriesInput
} from './evolution.types';
import { HistoryOperationRow, HistoryPositionRow } from './history-inputs';
import { MonthlySnapshotEntry, PriceQuality } from './portfolio-watch.types';

const STOCKS: string = 'class-stocks';
const FIXED: string = 'class-fixed';
const EMPTY_CLASS: string = 'class-empty';
const KNOWN: string[] = [STOCKS, FIXED, EMPTY_CLASS];
const NO_RATES: RateLookup = (): string | null => null;

function entry(assetId: string, valueMinor: number, quality: PriceQuality = 'exact', classId: string = STOCKS): MonthlySnapshotEntry {
    return {
        assetId,
        holdingKind: 'position',
        classId,
        quantity: '1',
        price: null,
        priceDate: null,
        valueMinor,
        currency: 'BRL',
        source: 'rebuilt',
        priceQuality: quality,
        notClosing: false
    };
}

function holding(id: string, assetId: string | null, valueMinor: number, extra: Partial<TodayHolding> = {}): TodayHolding {
    return {
        kind: 'position',
        id,
        assetId,
        classId: STOCKS,
        valueMinor,
        missingQuote: false,
        missingRate: false,
        estimated: false,
        matured: false,
        isSample: false,
        ...extra
    };
}

function trade(
    assetId: string,
    kind: 'buy' | 'sell',
    tradeDate: string,
    grossMinor: number,
    extra: Partial<CashOperationRow> = {}
): CashOperationRow {
    return {
        assetId,
        holderUserId: null,
        kind,
        tradeDate,
        settlementDate: null,
        quantity: '1',
        grossMinor,
        feesMinor: 0,
        withheldTaxMinor: null,
        currency: 'BRL',
        grossBrlMinor: null,
        appliedToPosition: true,
        ...extra
    };
}

function position(assetId: string, quantity: string = '1', extra: Partial<HistoryPositionRow> = {}): HistoryPositionRow {
    return { id: `pos-${assetId}`, assetId, holderUserId: null, quantity, averagePrice: null, createdOn: '2026-01-01', ...extra };
}

interface Scenario {
    readonly history: Map<string, MonthlySnapshotEntry[]>;
    readonly today: TodayHolding[];
    readonly positions?: HistoryPositionRow[];
    readonly quantityOperations?: HistoryOperationRow[];
    readonly cashOperations?: CashOperationRow[];
    readonly titles?: EvolutionTitleRow[];
    readonly rateOf?: RateLookup;
    readonly baseCurrency?: string;
}

function seriesOf(scenario: Scenario): { input: SeriesInput; points: EvolutionPoint[]; flows: EvolutionFlow[] } {
    const baseCurrency: string = scenario.baseCurrency ?? 'BRL';
    const resolve = classResolverOf(scenario.today, new Set<string>(KNOWN));
    const matured = maturedTitlesOf(scenario.today, scenario.titles ?? [], baseCurrency);
    const stops: EvolutionStop[] = [...monthStopsOf(scenario.history, resolve, matured), todayStopOf(scenario.today, '2026-11-28')];
    const sources: PositionFlowSources = {
        baseCurrency,
        positions: scenario.positions ?? [],
        quantityOperations: scenario.quantityOperations ?? [],
        cashOperations: scenario.cashOperations ?? [],
        currencyByAsset: new Map<string, string>([
            ['petr4', 'BRL'],
            ['vale3', 'BRL'],
            ['aapl', 'USD']
        ]),
        resolve
    };
    const flows: EvolutionFlow[] = [
        ...tradeFlowsOf(sources),
        ...manualFlowsOf(sources),
        ...titleFlowsOf(scenario.titles ?? [], baseCurrency, resolve)
    ];
    const input: SeriesInput = {
        baseCurrency,
        classIds: classIdsOf(KNOWN, stops, flows),
        stops,
        flowsByStop: byStop(stops, flows),
        incomesByStop: byStop(stops, incomesOf(sources, [])),
        rateOf: scenario.rateOf ?? NO_RATES
    };
    return { input, points: evolutionPointsOf(input), flows };
}

function expectClosing(points: readonly EvolutionPoint[]): void {
    let previous: number = 0;
    for (const point of points) {
        expect(point.totalMinor - previous).toBe(point.contributionMinor + point.appreciationMinor);
        expect(point.byClass.reduce((sum, item) => sum + item.valueMinor, 0)).toBe(point.totalMinor);
        expect(point.contributionByClass.reduce((sum, item) => sum + item.contributionMinor, 0)).toBe(point.contributionMinor);
        previous = point.totalMinor;
    }
}

describe('série da evolução', () => {
    it('cada ponto fecha ao centavo: total anterior + aporte + valorização, e a soma das classes é o total', () => {
        const { points } = seriesOf({
            history: new Map([
                ['2026-09', [entry('petr4', 10_000)]],
                ['2026-10', [entry('petr4', 21_000)]]
            ]),
            today: [holding('pos-petr4', 'petr4', 20_500)],
            positions: [position('petr4')],
            cashOperations: [
                trade('petr4', 'buy', '2026-08-10', 9_500, { feesMinor: 100 }),
                trade('petr4', 'buy', '2026-09-15', 10_000),
                trade('petr4', 'sell', '2026-11-03', 2_000, { feesMinor: 50 })
            ]
        });

        expectClosing(points);
        expect(points.map((point) => [point.kind, point.date, point.totalMinor, point.contributionMinor, point.appreciationMinor])).toEqual(
            [
                ['month', '2026-08-31', 10_000, 9_600, 400],
                ['month', '2026-09-30', 21_000, 10_000, 1_000],
                ['today', '2026-11-28', 20_500, -1_950, 1_450]
            ]
        );
        expect(points[2]?.byClass).toEqual([
            { classId: STOCKS, valueMinor: 20_500, shareBps: 10000 },
            { classId: FIXED, valueMinor: 0, shareBps: 0 },
            { classId: EMPTY_CLASS, valueMinor: 0, shareBps: 0 }
        ]);
    });

    it('um ativo sem preço fica fora do valor e do aporte do mês e conta em missingCount', () => {
        const { points } = seriesOf({
            history: new Map([
                ['2026-09', [entry('petr4', 10_000)]],
                ['2026-10', [entry('petr4', 10_000), entry('aapl', 0, 'missing')]]
            ]),
            today: [holding('pos-petr4', 'petr4', 10_000), holding('pos-aapl', 'aapl', 0, { missingQuote: true })],
            positions: [position('petr4'), position('aapl')],
            cashOperations: [
                trade('petr4', 'buy', '2026-08-10', 10_000),
                trade('aapl', 'buy', '2026-09-10', 50_000, { grossBrlMinor: 50_000 })
            ]
        });

        expectClosing(points);
        expect(points[1]).toMatchObject({ totalMinor: 10_000, contributionMinor: 0, appreciationMinor: 0, quality: { missingCount: 1 } });
        expect(points[2]?.quality.missingCount).toBe(1);
    });

    it('a venda de um ativo que estava sem preço no início do mês também fica fora do aporte', () => {
        const { points } = seriesOf({
            history: new Map([['2026-10', [entry('aapl', 0, 'missing')]]]),
            today: [holding('pos-aapl', 'aapl', 0, { missingQuote: false, valueMinor: 0 })],
            positions: [position('aapl', '0')],
            cashOperations: [trade('aapl', 'sell', '2026-11-05', 30_000, { grossBrlMinor: 30_000 })]
        });

        expect(points[1]).toMatchObject({ contributionMinor: 0, appreciationMinor: 0 });
    });

    it('o ranking ordena pela variação em R$, mostra a participação de antes e de agora e põe a classe sem valor no fim', () => {
        const { points } = seriesOf({
            history: new Map([['2026-10', [entry('petr4', 60_000), entry('cdb', 40_000, 'exact', FIXED)]]]),
            today: [holding('pos-petr4', 'petr4', 90_000), holding('cdb', null, 41_000, { kind: 'fixed_income', classId: FIXED })],
            positions: [position('petr4')],
            cashOperations: [trade('petr4', 'buy', '2026-11-05', 25_000)]
        });

        const ranking = rankingOf(points);
        expect(ranking.map((item) => item.classId)).toEqual([STOCKS, FIXED, EMPTY_CLASS]);
        expect(ranking[0]).toMatchObject({
            variationMinor: 30_000,
            contributionMinor: 25_000,
            appreciationMinor: 5_000,
            startShareBps: 6000,
            endShareBps: 6870
        });
        expect(ranking[1]).toMatchObject({ variationMinor: 1_000, startShareBps: 4000, endShareBps: 3130 });
    });

    it('a quantidade criada à mão entra como aporte no mês da criação, pelo preço médio', () => {
        const { points } = seriesOf({
            history: new Map([
                ['2026-10', []],
                ['2026-11', [entry('vale3', 62_000, 'estimated')]]
            ]),
            today: [holding('pos-vale3', 'vale3', 63_000)],
            positions: [position('vale3', '10', { averagePrice: '60', createdOn: '2026-10-12' })]
        });

        expectClosing(points);
        expect(points[1]).toMatchObject({ contributionMinor: 60_000, appreciationMinor: 2_000, quality: { estimatedShareBps: 10000 } });
        expect(points[2]).toMatchObject({ contributionMinor: 0, appreciationMinor: 1_000 });
    });

    it('a quantidade explicada pelas operações não vira aporte duas vezes', () => {
        const { flows } = seriesOf({
            history: new Map(),
            today: [holding('pos-vale3', 'vale3', 6_300)],
            positions: [position('vale3', '10', { averagePrice: '60', createdOn: '2026-10-12' })],
            quantityOperations: [
                {
                    assetId: 'vale3',
                    holderUserId: null,
                    kind: 'buy',
                    tradeDate: '2026-09-01',
                    lineNumber: 1,
                    quantity: '10',
                    unitPrice: '60',
                    countsForQuantity: true
                }
            ]
        });

        expect(flows).toEqual([]);
        expect(manualFlowsOf({ ...emptySources(), positions: [position('vale3', '4', { averagePrice: '60' })] })).toEqual([
            expect.objectContaining({ key: 'vale3', baseMinor: 24_000, date: '2026-01-01' })
        ]);
    });

    it('o título vencido segue no histórico pelo valor do vencimento, como na Visão geral', () => {
        const title: EvolutionTitleRow = {
            titleId: 'cdb',
            currency: 'BRL',
            appliedMinor: 100_000,
            appliedAt: '2026-07-10',
            maturityDate: '2026-09-15'
        };
        const { points } = seriesOf({
            history: new Map([
                ['2026-08', [entry('cdb', 101_000, 'exact', FIXED)]],
                ['2026-09', [entry('cdb', 102_000, 'exact', FIXED)]],
                ['2026-10', []]
            ]),
            today: [holding('cdb', null, 102_500, { kind: 'fixed_income', classId: FIXED, matured: true })],
            titles: [title]
        });

        expectClosing(points);
        expect(points.map((point) => point.totalMinor)).toEqual([101_000, 102_000, 102_500, 102_500]);
        expect(points.map((point) => point.contributionMinor)).toEqual([100_000, 0, 0, 0]);
    });

    it('a operação em dólar sem valor em reais é convertida pela PTAX do fim do mês', () => {
        const rateOf: RateLookup = (currency: string, date: string): string | null =>
            currency === 'USD' && date === '2026-10-31' ? '5' : null;
        const { input, points } = seriesOf({
            history: new Map([['2026-11', [entry('petr4', 600)]]]),
            today: [holding('pos-petr4', 'petr4', 600)],
            positions: [position('petr4')],
            cashOperations: [trade('petr4', 'buy', '2026-10-05', 100, { currency: 'USD' })],
            rateOf
        });

        expect(ratePairsOf(input.stops, input.flowsByStop, 'BRL')).toEqual([{ currency: 'USD', date: '2026-10-31' }]);
        expect(points[0]).toMatchObject({ contributionMinor: 500, appreciationMinor: 100 });
    });

    it('os proventos das operações entram no ponto e já estão dentro da valorização', () => {
        const { points } = seriesOf({
            history: new Map([['2026-11', [entry('petr4', 10_000)]]]),
            today: [holding('pos-petr4', 'petr4', 10_000)],
            positions: [position('petr4')],
            cashOperations: [
                trade('petr4', 'buy', '2026-10-01', 10_000),
                { ...trade('petr4', 'buy', '2026-11-10', 300), kind: 'income', appliedToPosition: false }
            ]
        });

        expect(points[1]).toMatchObject({ incomeMinor: 300, contributionMinor: 0, appreciationMinor: 0 });
    });

    it('a janela corta os pontos, o resumo do período fecha e o primeiro aporte vem das operações', () => {
        const { input, points } = seriesOf({
            history: new Map([
                ['2026-09', [entry('petr4', 10_000)]],
                ['2026-10', [entry('petr4', 21_000)]]
            ]),
            today: [holding('pos-petr4', 'petr4', 20_500)],
            positions: [position('petr4')],
            cashOperations: [trade('petr4', 'buy', '2026-08-10', 9_600), trade('petr4', 'buy', '2026-09-15', 10_000)]
        });

        const window = windowOf(points, { from: '2026-10', to: null, currentMonth: '2026-11' });
        expect(window.map((point) => point.date)).toEqual(['2026-09-30', '2026-11-28']);
        const period = periodOf(window);
        expect(period).toMatchObject({ startMinor: 21_000, endMinor: 20_500, contributionMinor: 0, appreciationMinor: -500 });
        expect(windowOf(points, { from: null, to: '2026-09', currentMonth: '2026-11' }).map((point) => point.kind)).toEqual(['month']);
        expect(periodOf([])).toBeNull();
        expect(rankingOf([])).toEqual([]);
        expect(firstContributionOf(input.stops, input.flowsByStop, 'BRL', NO_RATES)).toEqual({ month: '2026-08', totalMinor: 19_600 });
    });
});

function emptySources(): PositionFlowSources {
    return {
        baseCurrency: 'BRL',
        positions: [],
        quantityOperations: [],
        cashOperations: [],
        currencyByAsset: new Map([['vale3', 'BRL']]),
        resolve: (): string | null => STOCKS
    };
}
