import { describe, expect, it } from 'vitest';
import { INVESTMENT_GROUPS, InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import { sharesBpsOf } from '../../portfolio/services/portfolio-snapshot.service';
import {
    UnifiedGroupSummary,
    UnifiedPortfolio,
    UnifiedPortfolioItem,
    UnifiedReplacedItem
} from '../../unified-portfolio/services/unified-portfolio.service';
import { buildGroupContribution, missingSplitPlan } from './group-contribution';
import { GroupContributionPlan, GroupContributionState, GroupTargetMap } from './group-targets.types';

const PROTOTYPE_TARGETS: GroupTargetMap = {
    fixed_income: 6000,
    stocks: 2500,
    real_estate_funds: 1500,
    international: 0,
    crypto: 0
};

function expectStatus<S extends GroupContributionPlan['status']>(
    plan: GroupContributionPlan,
    status: S
): Extract<GroupContributionPlan, { readonly status: S }> {
    expect(plan.status).toBe(status);
    return plan as Extract<GroupContributionPlan, { readonly status: S }>;
}

function fundedOf(groups: readonly GroupContributionState[]): GroupContributionState[] {
    return groups.filter((group) => group.amountMinor > 0);
}

function makeItem(overrides: Partial<UnifiedPortfolioItem> = {}): UnifiedPortfolioItem {
    return {
        kind: 'balance',
        id: '0199c3a0-0000-7000-8000-000000000001',
        group: 'fixed_income',
        name: 'CDB com liquidez diária',
        symbol: null,
        bank: 'Banco Exemplo',
        product: 'CDB',
        assetId: null,
        classId: null,
        market: null,
        quantity: null,
        unitPrice: null,
        priceCurrency: null,
        nativeValueMinor: 2_800_000,
        nativeCurrency: 'BRL',
        valueMinor: 2_800_000,
        valueDate: '2027-01-02',
        valueSource: 'balance',
        balanceSource: 'manual',
        isGroupTotal: false,
        uncertain: false,
        missingQuote: false,
        stale: false,
        missingRate: false,
        estimated: false,
        matured: false,
        indexDataMissing: false,
        replaces: null,
        ...overrides
    };
}

function portfolioFromItems(items: readonly UnifiedPortfolioItem[], replacedItems: readonly UnifiedReplacedItem[] = []): UnifiedPortfolio {
    const rawValues: number[] = INVESTMENT_GROUPS.map((group: InvestmentGroup): number =>
        items.filter((item) => item.group === group).reduce((sum, item) => sum + item.valueMinor, 0)
    );
    const totalMinor: number = rawValues.reduce((sum, value) => sum + value, 0);
    const shares: number[] = sharesBpsOf(rawValues, totalMinor);
    const groups: UnifiedGroupSummary[] = INVESTMENT_GROUPS.map((group: InvestmentGroup, index: number): UnifiedGroupSummary => ({
        group,
        valueMinor: rawValues[index] ?? 0,
        shareBps: shares[index] ?? 0,
        hasGroupTotal: false,
        items: items.filter((item) => item.group === group),
        replacedItems: index === 1 ? [...replacedItems] : []
    }));
    return {
        currency: 'BRL',
        asOf: '2027-01-02',
        empty: items.length === 0,
        totalMinor,
        usdRate: null,
        groups,
        quality: {
            missingQuotes: items.filter((item) => item.missingQuote).length,
            staleQuotes: items.filter((item) => item.stale).length,
            missingRates: items.filter((item) => item.missingRate).length,
            estimatedFixedIncome: items.filter((item) => item.estimated).length,
            indexDataMissing: items.filter((item) => item.indexDataMissing).length,
            uncertainBalances: items.filter((item) => item.uncertain).length
        }
    };
}

function prototypePortfolio(): UnifiedPortfolio {
    return portfolioFromItems([
        makeItem({
            id: '0199c3a0-0000-7000-8000-000000000011',
            group: 'fixed_income',
            name: 'CDB com liquidez diária',
            valueMinor: 2_800_000,
            nativeValueMinor: 2_800_000
        }),
        makeItem({
            id: '0199c3a0-0000-7000-8000-000000000012',
            group: 'fixed_income',
            name: 'Tesouro IPCA+ 2035',
            valueMinor: 1_440_000,
            nativeValueMinor: 1_440_000
        }),
        makeItem({
            id: '0199c3a0-0000-7000-8000-000000000013',
            kind: 'position',
            group: 'stocks',
            name: 'ETF de ações brasileiras',
            symbol: 'BOVA11',
            valueMinor: 900_000,
            nativeValueMinor: 900_000,
            valueSource: 'quote',
            balanceSource: null
        }),
        makeItem({
            id: '0199c3a0-0000-7000-8000-000000000014',
            kind: 'position',
            group: 'real_estate_funds',
            name: 'Fundos imobiliários',
            symbol: 'HGLG11',
            valueMinor: 1_100_000,
            nativeValueMinor: 1_100_000,
            valueSource: 'quote',
            balanceSource: null
        })
    ]);
}

describe('buildGroupContribution — dados do protótipo', () => {
    it('aporte de R$ 1.200,00 vai inteiro para ações, com antes e depois exatos e sem nome de ativo', () => {
        const plan = expectStatus(
            buildGroupContribution({
                portfolio: prototypePortfolio(),
                targets: PROTOTYPE_TARGETS,
                amountMinor: 120_000
            }),
            'ready'
        );

        expect(plan.currency).toBe('BRL');
        expect(plan.amountMinor).toBe(120_000);
        expect(plan.totalBeforeMinor).toBe(6_240_000);
        expect(plan.totalAfterMinor).toBe(6_360_000);
        expect(plan.priorityGroup).toBe('stocks');
        expect('allocations' in plan).toBe(false);
        expect('blockedItems' in plan).toBe(false);
        expect('suggestedTargets' in plan).toBe(false);
        expect(fundedOf(plan.groups)).toEqual([
            {
                group: 'stocks',
                amountMinor: 120_000,
                valueBeforeMinor: 900_000,
                valueAfterMinor: 1_020_000,
                shareBeforeBps: 1442,
                shareAfterBps: 1604,
                targetBps: 2500
            }
        ]);
        expect(plan.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(120_000);
        expect(plan.groups.reduce((sum, item) => sum + item.shareBeforeBps, 0)).toBe(10_000);
        expect(plan.groups.reduce((sum, item) => sum + item.shareAfterBps, 0)).toBe(10_000);
        const serialized = JSON.stringify(plan);
        for (const forbidden of ['CDB', 'Tesouro', 'IPCA', 'ETF', 'BOVA11', 'HGLG11', 'Fundos imobiliários', 'Banco Exemplo']) {
            expect(serialized).not.toContain(forbidden);
        }
    });

    it('aporte de R$ 9.000,00 dá R$ 8.573,74 em ações e R$ 426,26 em renda fixa, somando no centavo', () => {
        const plan = expectStatus(
            buildGroupContribution({
                portfolio: prototypePortfolio(),
                targets: PROTOTYPE_TARGETS,
                amountMinor: 900_000
            }),
            'ready'
        );

        expect(plan.totalBeforeMinor).toBe(6_240_000);
        expect(plan.totalAfterMinor).toBe(7_140_000);
        expect(plan.priorityGroup).toBe('stocks');
        expect(fundedOf(plan.groups)).toEqual([
            {
                group: 'fixed_income',
                amountMinor: 42_626,
                valueBeforeMinor: 4_240_000,
                valueAfterMinor: 4_282_626,
                shareBeforeBps: 6795,
                shareAfterBps: 5998,
                targetBps: 6000
            },
            {
                group: 'stocks',
                amountMinor: 857_374,
                valueBeforeMinor: 900_000,
                valueAfterMinor: 1_757_374,
                shareBeforeBps: 1442,
                shareAfterBps: 2461,
                targetBps: 2500
            }
        ]);
        expect(plan.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(900_000);
        expect(plan.groups.reduce((sum, item) => sum + item.shareAfterBps, 0)).toBe(10_000);
    });

    it('sem valor responde apenas group_only e priorityGroup, sem saldos, percentuais nem aportes zerados', () => {
        const plan = buildGroupContribution({
            portfolio: prototypePortfolio(),
            targets: PROTOTYPE_TARGETS,
            amountMinor: null
        });

        expect(plan).toEqual({
            status: 'group_only',
            priorityGroup: 'stocks'
        });
    });
});

describe('buildGroupContribution — bordas, centavos e bloqueios', () => {
    it('soma exata no centavo para valores ímpares e carteira vazia', () => {
        const split: GroupTargetMap = {
            fixed_income: 3334,
            stocks: 3333,
            real_estate_funds: 3333,
            international: 0,
            crypto: 0
        };
        const empty = portfolioFromItems([]);

        for (const amountMinor of [1, 2, 100, 101, 999_999, 1_000_001]) {
            const plan = expectStatus(buildGroupContribution({ portfolio: empty, targets: split, amountMinor }), 'ready');
            expect(plan.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(amountMinor);
            expect(plan.priorityGroup).toBe('fixed_income');
        }
    });

    it('nunca destina centavo a grupo com meta 0% mesmo quando ele representa quase toda a carteira', () => {
        const portfolio = portfolioFromItems([
            makeItem({ id: '0199c3a0-0000-7000-8000-000000000021', group: 'crypto', valueMinor: 5_000_000, nativeValueMinor: 5_000_000 })
        ]);

        const plan = expectStatus(buildGroupContribution({ portfolio, targets: PROTOTYPE_TARGETS, amountMinor: 100_000 }), 'ready');

        expect(fundedOf(plan.groups).map((item) => item.group)).toEqual(['fixed_income', 'stocks', 'real_estate_funds']);
        expect(plan.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(100_000);
        expect(plan.priorityGroup).toBe('fixed_income');
    });

    it('bloqueia saldo em dúvida, sem cotação, sem câmbio e título sem índice, identificando cada item', () => {
        const uncertain = makeItem({
            id: '0199c3a0-0000-7000-8000-000000000031',
            group: 'fixed_income',
            name: 'CDB em dúvida',
            bank: 'Banco A',
            uncertain: true
        });
        const noIndex = makeItem({
            id: '0199c3a0-0000-7000-8000-000000000034',
            kind: 'fixed_income',
            group: 'fixed_income',
            name: 'CDB antigo',
            bank: 'Banco B',
            product: 'cdb',
            valueMinor: 1_000_000,
            nativeValueMinor: 1_000_000,
            valueSource: 'curve',
            balanceSource: null,
            indexDataMissing: true
        });
        const noQuote = makeItem({
            id: '0199c3a0-0000-7000-8000-000000000032',
            kind: 'position',
            group: 'stocks',
            name: 'Empresa Sem Cotação',
            symbol: 'NOQU3',
            bank: null,
            product: null,
            valueMinor: 0,
            nativeValueMinor: 0,
            valueSource: 'quote',
            balanceSource: null,
            missingQuote: true
        });
        const noRate = makeItem({
            id: '0199c3a0-0000-7000-8000-000000000033',
            kind: 'position',
            group: 'international',
            name: 'Vanguard S&P 500',
            symbol: 'VOO',
            bank: null,
            product: null,
            valueMinor: 0,
            nativeValueMinor: 200_000,
            nativeCurrency: 'USD',
            valueSource: 'quote',
            balanceSource: null,
            missingRate: true
        });

        const plan = buildGroupContribution({
            portfolio: portfolioFromItems([uncertain, noIndex, noQuote, noRate]),
            targets: PROTOTYPE_TARGETS,
            amountMinor: 120_000
        });

        expect(plan).toEqual({
            status: 'uncertain_balances',
            blockedItems: [
                {
                    kind: 'balance',
                    id: uncertain.id,
                    group: 'fixed_income',
                    name: 'CDB em dúvida',
                    symbol: null,
                    bank: 'Banco A',
                    product: 'CDB',
                    reason: 'uncertain_balance'
                },
                {
                    kind: 'fixed_income',
                    id: noIndex.id,
                    group: 'fixed_income',
                    name: 'CDB antigo',
                    symbol: null,
                    bank: 'Banco B',
                    product: 'cdb',
                    reason: 'missing_index'
                },
                {
                    kind: 'position',
                    id: noQuote.id,
                    group: 'stocks',
                    name: 'Empresa Sem Cotação',
                    symbol: 'NOQU3',
                    bank: null,
                    product: null,
                    reason: 'missing_quote'
                },
                {
                    kind: 'position',
                    id: noRate.id,
                    group: 'international',
                    name: 'Vanguard S&P 500',
                    symbol: 'VOO',
                    bank: null,
                    product: null,
                    reason: 'missing_rate'
                }
            ]
        });
    });

    it('não bloqueia itens apenas com stale, estimated ou matured', () => {
        const portfolio = portfolioFromItems([
            makeItem({
                id: '0199c3a0-0000-7000-8000-000000000051',
                kind: 'fixed_income',
                group: 'fixed_income',
                valueMinor: 4_240_000,
                nativeValueMinor: 4_240_000,
                valueSource: 'curve',
                balanceSource: null,
                estimated: true,
                matured: true
            }),
            makeItem({
                id: '0199c3a0-0000-7000-8000-000000000052',
                kind: 'position',
                group: 'stocks',
                symbol: 'BOVA11',
                valueMinor: 900_000,
                nativeValueMinor: 900_000,
                valueSource: 'quote',
                balanceSource: null,
                stale: true
            })
        ]);

        const withAmount = expectStatus(buildGroupContribution({ portfolio, targets: PROTOTYPE_TARGETS, amountMinor: 100_000 }), 'ready');
        const withoutAmount = expectStatus(
            buildGroupContribution({ portfolio, targets: PROTOTYPE_TARGETS, amountMinor: null }),
            'group_only'
        );

        expect(withAmount.groups.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(100_000);
        expect(withoutAmount.priorityGroup).toBe('real_estate_funds');
    });

    it('ignora itens substituídos sem cotação porque já foram cobertos por saldo confirmado', () => {
        const replaced: UnifiedReplacedItem = {
            kind: 'position',
            id: '0199c3a0-0000-7000-8000-000000000041',
            name: 'Sem Cotação',
            symbol: 'NOQU3',
            valueMinor: null,
            valueDate: null,
            missingQuote: true,
            missingRate: false,
            replacedBy: 'item_balance',
            replacedByBalanceId: '0199c3a0-0000-7000-8000-000000000042'
        };
        const portfolio = portfolioFromItems(
            [
                makeItem({
                    id: '0199c3a0-0000-7000-8000-000000000042',
                    group: 'stocks',
                    name: 'Saldo confirmado',
                    valueMinor: 900_000,
                    nativeValueMinor: 900_000
                })
            ],
            [replaced]
        );

        const plan = expectStatus(buildGroupContribution({ portfolio, targets: PROTOTYPE_TARGETS, amountMinor: 100_000 }), 'ready');

        expect(JSON.stringify(plan)).not.toContain('NOQU3');
    });

    it('missingSplitPlan devolve apenas o estado missing_split com a sugestão opcional', () => {
        const suggestion = [
            { group: 'fixed_income' as const, targetBps: 6000 },
            { group: 'stocks' as const, targetBps: 2500 },
            { group: 'real_estate_funds' as const, targetBps: 1500 },
            { group: 'international' as const, targetBps: 0 },
            { group: 'crypto' as const, targetBps: 0 }
        ];

        expect(missingSplitPlan(suggestion)).toEqual({
            status: 'missing_split',
            suggestedTargets: suggestion
        });
    });
});
