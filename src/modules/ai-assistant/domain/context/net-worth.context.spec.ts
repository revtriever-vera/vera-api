import { describe, expect, it } from 'vitest';
import { AiNetWorthContext, BuiltContext } from './ai-context.types';
import { markerKeyOf } from './context-keys';
import { buildNetWorthContext, NET_WORTH_CONTEXT_MAX_ITEMS, NetWorthContextItem, NetWorthContextSource } from './net-worth.context';

const ITEM_ID: string = '0199f3a0-1111-7222-8333-444455556666';
const POISON_NAME: string = 'Apto da Rua Maria 302';

function item(overrides: Partial<NetWorthContextItem> = {}): NetWorthContextItem {
    return {
        id: ITEM_ID,
        kind: 'real_estate',
        side: 'asset',
        name: null,
        valueMinor: 40_000_000,
        nativeValueMinor: 40_000_000,
        informedMinor: 40_000_000,
        estimatedMinor: null,
        estimated: false,
        paidInstallmentsSince: 0,
        installmentsLeft: null,
        installmentsLeftNow: null,
        installmentMinor: null,
        recurringSeriesId: null,
        linkBroken: false,
        suggestedSeries: [],
        valueDate: '2026-10-05',
        stale: false,
        endedOn: null,
        holderUserId: null,
        ...overrides
    };
}

function source(overrides: Partial<NetWorthContextSource> = {}): NetWorthContextSource {
    return {
        baseCurrency: 'BRL',
        asOf: '2026-11-28',
        netMinor: 21_000_000,
        assetsMinor: 40_000_000,
        debtsMinor: 25_000_000,
        investments: { included: true, valueMinor: 6_000_000, missingQuotes: 0 },
        missingRate: false,
        items: [item(), item({ kind: 'mortgage', side: 'debt', valueMinor: 25_000_000, nativeValueMinor: 25_000_000 })],
        ...overrides
    };
}

function build(overrides: Partial<NetWorthContextSource> = {}): BuiltContext<AiNetWorthContext> {
    return buildNetWorthContext(source(overrides), 'pt-BR');
}

describe('buildNetWorthContext', () => {
    it('devolve os totais da página formatados, com o que tem somando investido e bens', () => {
        const { payload } = build();
        expect(payload).toMatchObject({
            moeda_base: 'BRL',
            data: '2026-11-28',
            patrimonio_liquido: 'R$ 210.000',
            o_que_tem: 'R$ 460.000',
            total_investido: 'R$ 60.000',
            bens_informados: 'R$ 400.000',
            o_que_deve: 'R$ 250.000',
            sem_itens: false,
            onde_informar: { tela: 'Visão geral', link: '/net-worth' }
        });
        expect(payload).not.toHaveProperty('sem_valor');
    });

    it('descreve cada item pelo tipo e por uma chave, sem o nome livre nem o id', () => {
        const built: BuiltContext<AiNetWorthContext> = build({ items: [item({ name: POISON_NAME })] });
        expect(built.payload.itens).toEqual([
            {
                chave: 'custom_1',
                tipo: 'Imóvel',
                lado: 'tem',
                valor: 'R$ 400.000',
                informado_em: '2026-10-05',
                desatualizado: false,
                estimado: false
            }
        ]);
        const sent: string = JSON.stringify(built.payload);
        expect(sent).not.toContain(POISON_NAME);
        expect(sent).not.toContain(ITEM_ID);
        expect(built.keys.get(markerKeyOf('bem', 'custom_1'))).toEqual({ kind: 'bem', name: POISON_NAME });
    });

    it('usa o nome do tipo no marcador quando o item não tem nome', () => {
        const built: BuiltContext<AiNetWorthContext> = build({ items: [item({ kind: 'vehicle', name: null })] });
        expect(built.keys.get(markerKeyOf('bem', 'custom_1'))).toEqual({ kind: 'bem', name: 'Carro' });
        expect(buildNetWorthContext(source({ items: [item({ kind: 'vehicle' })] }), 'en').payload.itens[0]?.tipo).toBe('Car');
    });

    it('marca a dívida e o valor estimado e desatualizado', () => {
        const { payload } = build({
            items: [
                item({ kind: 'mortgage', side: 'debt', stale: true, estimated: true, estimatedMinor: 24_000_000, valueMinor: 24_000_000 })
            ]
        });
        expect(payload.itens[0]).toMatchObject({ lado: 'deve', valor: 'R$ 240.000', desatualizado: true, estimado: true });
    });

    it('não marca estimado quando a API não estimou', () => {
        const { payload } = build({ items: [item(), item({ kind: 'mortgage', side: 'debt', paidInstallmentsSince: 2 })] });
        expect(payload.itens.map((entry) => entry.estimado)).toEqual([false, false]);
    });

    it('deixa de fora o item encerrado até hoje e mantém o que encerra depois', () => {
        const { payload } = build({
            items: [item({ endedOn: '2026-11-28' }), item({ kind: 'vehicle', endedOn: '2026-12-10' })]
        });
        expect(payload.itens.map((entry) => entry.tipo)).toEqual(['Carro']);
    });

    it('sem itens ativos diz sem_itens e mantém o total investido', () => {
        const { payload } = build({ items: [], assetsMinor: 0, debtsMinor: 0, netMinor: 6_000_000 });
        expect(payload).toMatchObject({ sem_itens: true, itens: [], total_investido: 'R$ 60.000', patrimonio_liquido: 'R$ 60.000' });
    });

    it('com o módulo de investimentos desligado, total_investido é nulo e não entra no que tem', () => {
        const { payload } = build({ investments: { included: false, valueMinor: 0, missingQuotes: 0 }, netMinor: 15_000_000 });
        expect(payload.total_investido).toBeNull();
        expect(payload.o_que_tem).toBe('R$ 400.000');
    });

    it('marca sem_valor quando falta cotação nos investimentos ou câmbio para os itens', () => {
        expect(build({ investments: { included: true, valueMinor: 6_000_000, missingQuotes: 2 } }).payload.sem_valor).toEqual({
            ativos: 2,
            motivos: ['sem_cotacao']
        });
        const rated: AiNetWorthContext = build({ baseCurrency: 'USD', missingRate: true }).payload;
        expect(rated.sem_valor).toEqual({ ativos: 2, motivos: ['sem_cambio'] });
        expect(rated.itens.map((entry) => entry.valor)).toEqual([null, null]);
    });

    it('cita só os números que formatou, inclusive a data do item', () => {
        const { numbers } = build({ items: [item()] });
        expect(numbers).toEqual(expect.arrayContaining([210_000, 460_000, 60_000, 400_000, 250_000, 2026, 10, 5]));
    });

    it(`manda no máximo ${String(NET_WORTH_CONTEXT_MAX_ITEMS)} itens, os de maior valor, na ordem da página`, () => {
        const many: NetWorthContextItem[] = Array.from(
            { length: NET_WORTH_CONTEXT_MAX_ITEMS + 2 },
            (_unused: unknown, index: number): NetWorthContextItem => item({ valueMinor: (index + 1) * 100_000 })
        );
        const { payload } = build({ items: many });
        expect(payload.itens).toHaveLength(NET_WORTH_CONTEXT_MAX_ITEMS);
        expect(payload.itens[0]?.valor).toBe('R$ 3.000');
        expect(payload.itens.at(-1)?.valor).toBe('R$ 32.000');
    });
});
