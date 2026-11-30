import { describe, expect, it } from 'vitest';
import { simulationOf } from './evolution-simulation';
import { SimulationHolding } from './simulation-inputs';
import { Simulation, SimulationClose, SimulationInput, SimulationPair, SimulationSourceData } from './simulation.types';

const WEEKS: string[] = ['2026-11-06', '2026-11-13', '2026-11-20'];
const TODAY: string = '2026-11-29';
const CLASS_A: string = 'class-a';
const CLASS_B: string = 'class-b';

function holding(assetId: string, valueMinor: number, overrides: Partial<SimulationHolding> = {}): SimulationHolding {
    return {
        kind: 'position',
        id: `h-${assetId}`,
        assetId,
        classId: CLASS_A,
        valueMinor,
        valueSource: 'brapi',
        quantity: '10',
        nativeCurrency: 'BRL',
        nativeValueMinor: valueMinor,
        estimated: false,
        isSample: false,
        isZeroQuantity: false,
        matured: false,
        ...overrides
    };
}

function closes(
    assetId: string,
    prices: readonly (string | null)[],
    currency: string = 'BRL',
    adjusted: readonly (string | null)[] = []
): SimulationClose[] {
    return prices.map((price: string | null, index: number): SimulationClose => ({
        assetId,
        periodEnd: WEEKS[index] ?? '',
        price,
        adjustedPrice: adjusted[index] ?? null,
        currency,
        missed: price === null
    }));
}

function input(holdings: SimulationHolding[], source: Partial<SimulationSourceData>, baseCurrency: string = 'BRL'): SimulationInput {
    return {
        today: TODAY,
        baseCurrency,
        classIds: [CLASS_A, CLASS_B],
        holdings,
        source: {
            weeks: WEEKS,
            closes: [],
            pending: [],
            freeHistory: new Set<string>(
                holdings.flatMap((item: SimulationHolding): string[] => (item.assetId === null ? [] : [item.assetId]))
            ),
            rates: new Map(),
            factors: new Map(),
            ...source
        }
    };
}

function totals(simulation: Simulation | null): [string, string, number][] {
    return (simulation?.points ?? []).map((point) => [point.kind, point.date, point.totalMinor]);
}

describe('simulationOf', () => {
    it('quantidade de hoje vezes o fechamento de cada semana, e o hoje com o valor de hoje da Visão geral', () => {
        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 40_000)], { closes: closes('itub', ['35.10', '36', '38.25']) })
        );

        expect(simulation).toMatchObject({ status: 'ready', fromDate: '2026-11-06', toDate: TODAY, coverageBps: 10000, excluded: [] });
        expect(totals(simulation)).toEqual([
            ['week', '2026-11-06', 35_100],
            ['week', '2026-11-13', 36_000],
            ['week', '2026-11-20', 38_250],
            ['today', TODAY, 40_000]
        ]);
        expect(simulation?.points[0]?.byClass).toEqual([
            { classId: CLASS_A, valueMinor: 35_100, shareBps: 10000 },
            { classId: CLASS_B, valueMinor: 0, shareBps: 0 }
        ]);
    });

    it('cesta fixa: o ativo sem uma das semanas sai de todos os pontos', () => {
        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 90_000), holding('wege', 10_000)], {
                closes: [...closes('itub', ['9', '9', '9']), ...closes('wege', ['1', null, '1'])]
            })
        );

        expect(totals(simulation).map(([, , total]) => total)).toEqual([9_000, 9_000, 9_000, 90_000]);
        expect(simulation?.excluded).toEqual([{ key: 'wege', holdingKind: 'position', valueMinor: 10_000, reason: 'no_price' }]);
        expect(simulation?.coverageBps).toBe(9000);
    });

    it('cobertura de 79% não tem simulação; de 80% tem', () => {
        const below: Simulation | null = simulationOf(
            input([holding('itub', 79_000), holding('aapl', 21_000)], {
                closes: closes('itub', ['9', '9', '9']),
                freeHistory: new Set<string>(['itub'])
            })
        );
        const enough: Simulation | null = simulationOf(
            input([holding('itub', 80_000), holding('btc', 20_000)], {
                closes: closes('itub', ['9', '9', '9']),
                freeHistory: new Set<string>(['itub'])
            })
        );

        expect(below).toBeNull();
        expect(enough?.coverageBps).toBe(8000);
        expect(enough?.excluded).toEqual([{ key: 'btc', holdingKind: 'position', valueMinor: 20_000, reason: 'no_free_history' }]);
    });

    it('com 85% de cobertura, o hoje simulado é a soma da cesta, menor que o hoje real', () => {
        const simulation: Simulation | null = simulationOf(
            input([holding('fundo', 85_000), holding('btc', 15_000)], {
                closes: closes('fundo', ['8', '8', '8']),
                freeHistory: new Set<string>(['fundo'])
            })
        );

        expect(simulation?.coverageBps).toBe(8500);
        expect(simulation?.points.at(-1)).toMatchObject({ kind: 'today', totalMinor: 85_000 });
    });

    it('só a semana mais nova faltando: pronta, com as semanas guardadas', () => {
        const pending: SimulationPair[] = [{ assetId: 'itub', periodEnd: '2026-11-20' }];
        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 40_000)], { closes: closes('itub', ['35', '36']), pending })
        );

        expect(simulation?.status).toBe('ready');
        expect(totals(simulation).map(([kind, date]) => `${kind}:${date}`)).toEqual([
            'week:2026-11-06',
            'week:2026-11-13',
            `today:${TODAY}`
        ]);
    });

    it('uma semana do meio faltando, com par buscável, está em construção', () => {
        const pending: SimulationPair[] = [{ assetId: 'wege', periodEnd: '2026-11-13' }];
        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 50_000), holding('wege', 50_000)], { closes: closes('itub', ['9', '9', '9']), pending })
        );

        expect(simulation).toMatchObject({ status: 'building', coverageBps: 5000 });
    });

    it('pares só adiados (nada guardado, nada pendente) dão pronta, com os ativos fora por falta de preço', () => {
        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 85_000), holding('wege', 15_000)], { closes: closes('itub', ['9', '9', '9']) })
        );

        expect(simulation?.status).toBe('ready');
        expect(simulation?.excluded.map((item) => [item.key, item.reason])).toEqual([['wege', 'no_price']]);
    });

    it('ativo em dólar com base em real vai pela PTAX de cada sexta; sem PTAX, fica fora por câmbio', () => {
        const usd: SimulationHolding = holding('ivv', 100_000, { nativeCurrency: 'USD', quantity: '2' });
        const rates: Map<string, Map<string, string>> = new Map([
            [
                'USD',
                new Map([
                    ['2026-11-06', '5'],
                    ['2026-11-13', '5.5'],
                    ['2026-11-20', '6']
                ])
            ]
        ]);
        const converted: Simulation | null = simulationOf(input([usd], { closes: closes('ivv', ['10', '10', '10'], 'USD'), rates }));
        const withoutRate: Simulation | null = simulationOf(
            input([usd, holding('itub', 900_000)], {
                closes: [...closes('ivv', ['10', '10', '10'], 'USD'), ...closes('itub', ['9', '9', '9'])]
            })
        );

        expect(totals(converted).map(([, , total]) => total)).toEqual([10_000, 11_000, 12_000, 100_000]);
        expect(withoutRate?.excluded).toEqual([{ key: 'ivv', holdingKind: 'position', valueMinor: 100_000, reason: 'no_rate' }]);
    });

    it('base em dólar converte o ativo em real pela PTAX da sexta', () => {
        const rates: Map<string, Map<string, string>> = new Map([
            ['USD', new Map(WEEKS.map((week: string): [string, string] => [week, '5']))]
        ]);

        const simulation: Simulation | null = simulationOf(
            input([holding('itub', 2_000)], { closes: closes('itub', ['10', '10', '10']), rates }, 'USD')
        );

        expect(totals(simulation).map(([, , total]) => total)).toEqual([2_000, 2_000, 2_000, 2_000]);
    });

    it('um desdobramento no meio da janela tira o ativo da simulação; o provento comum não', () => {
        const split: Simulation | null = simulationOf(
            input([holding('abcd', 10_000), holding('itub', 90_000)], {
                closes: [
                    ...closes('abcd', ['40', '10', '10'], 'BRL', ['10', '10', '10']),
                    ...closes('itub', ['9', '9', '9'], 'BRL', ['8.9', '8.95', '9'])
                ]
            })
        );

        expect(split?.excluded.map((item) => [item.key, item.reason])).toEqual([['abcd', 'corporate_event']]);
    });

    it('preço manual fica fora; o título de renda fixa segue o fator da curva e marca o estimado', () => {
        const title: SimulationHolding = holding('t', 100_000, {
            kind: 'fixed_income',
            id: 'title-1',
            assetId: null,
            classId: CLASS_B,
            valueSource: 'curve_cdi'
        });
        const manual: SimulationHolding = holding('casa', 5_000, { valueSource: 'manual' });
        const factors = new Map([
            [
                'title-1',
                [
                    { date: '2026-11-06', factor: '0.98', estimated: false },
                    { date: '2026-11-13', factor: '0.99', estimated: false },
                    { date: '2026-11-20', factor: '0.995', estimated: true }
                ]
            ]
        ]);

        const simulation: Simulation | null = simulationOf(input([title, manual], { factors }));

        expect(totals(simulation).map(([, , total]) => total)).toEqual([98_000, 99_000, 99_500, 100_000]);
        expect(simulation?.points.map((point) => point.estimated)).toEqual([false, false, true, false]);
        expect(simulation?.points[0]?.byClass[1]).toEqual({ classId: CLASS_B, valueMinor: 98_000, shareBps: 10000 });
        expect(simulation?.excluded).toEqual([{ key: 'casa', holdingKind: 'position', valueMinor: 5_000, reason: 'manual_price' }]);
    });
});
