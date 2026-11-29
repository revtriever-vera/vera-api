import { describe, expect, it } from 'vitest';
import { CategoryInfo, CategoryMonthNet } from './spending-summary.types';
import { weekOutlierLine, weekSpentLine } from './week-spending-lines';
import { WeekCategoryNet, WeekSpending, weekSpendingOf } from './week-spending';

function category(id: string, kind: string, position: number): CategoryInfo {
    return { id, systemKey: null, name: id, icon: 'Tag', kind, flexibility: null, position };
}

const CATEGORIES: CategoryInfo[] = [
    category('delivery', 'expense', 1),
    category('market', 'expense', 2),
    category('fuel', 'expense', 3),
    category('salary', 'income', 4),
    category('card', 'transfer', 5)
];

function month(
    monthKey: string,
    categoryId: string | null,
    netMinor: number,
    outflowMinor: number = Math.min(netMinor, 0)
): CategoryMonthNet {
    return { month: monthKey, categoryId, netMinor, outflowMinor, outflowCount: 1, transactionCount: 1 };
}

function week(categoryId: string | null, netMinor: number, outflowMinor: number = Math.min(netMinor, 0)): WeekCategoryNet {
    return { categoryId, netMinor, outflowMinor };
}

const HISTORY: CategoryMonthNet[] = ['2026-08', '2026-09', '2026-10'].flatMap((key: string): CategoryMonthNet[] => [
    month(key, 'delivery', -65_000),
    month(key, 'market', -130_000),
    month(key, 'fuel', -43_450),
    month(key, 'salary', 1_000_000),
    month(key, 'card', -200_000)
]);

function spendingOf(weekNets: WeekCategoryNet[], months: CategoryMonthNet[] = HISTORY): WeekSpending {
    return weekSpendingOf({
        currentMonth: '2026-11',
        week: weekNets,
        months,
        monthsWithData: ['2026-08', '2026-09', '2026-10', '2026-11'],
        categories: CATEGORIES
    });
}

describe('weekSpendingOf', () => {
    it('soma os gastos e o que ficou sem categoria, sem transferência nem fatura, e divide a média mensal por 4,345', () => {
        const spending: WeekSpending = spendingOf([
            week('delivery', -31_000),
            week('market', -20_000),
            week('salary', 500_000),
            week('card', -150_000),
            week(null, -5_000),
            week('removed', 2_000, -1_000)
        ]);

        expect(spending.spentMinor).toBe(57_000);
        expect(spending.weeklyAverageMinor).toBe(54_879);
    });

    it('a categoria que mais fugiu é a de maior diferença entre as que passaram 1,5 vez a média com mais de R$ 50,00 de diferença', () => {
        const spending: WeekSpending = spendingOf([week('delivery', -31_000), week('market', -40_000), week('fuel', -15_001)]);

        expect(spending.outlier?.category.id).toBe('delivery');
        expect(spending.outlier?.spentMinor).toBe(31_000);
        expect(spending.outlier?.usualMinor).toBe(14_960);
    });

    it('sem passar de 1,5 vez, com diferença de até R$ 50,00 ou sem média da própria categoria, não há categoria fora do padrão', () => {
        expect(spendingOf([week('delivery', -22_439)]).outlier).toBeNull();
        expect(spendingOf([week('fuel', -15_000)]).outlier).toBeNull();
        expect(spendingOf([week('delivery', -31_000)], []).outlier).toBeNull();
        expect(spendingOf([week('delivery', -31_000)], []).weeklyAverageMinor).toBe(0);
    });

    it('no empate a categoria que vem antes na lista ganha', () => {
        const months: CategoryMonthNet[] = HISTORY.map((net: CategoryMonthNet) =>
            net.categoryId === 'market' ? { ...net, netMinor: -65_000 } : net
        );

        expect(spendingOf([week('market', -31_000), week('delivery', -31_000)], months).outlier?.category.id).toBe('delivery');
    });
});

describe('linhas de gastos do resumo', () => {
    it('escreve o gasto contra a média e a categoria fora do padrão, em pt-BR e em inglês', () => {
        expect(weekSpentLine(184_000, 150_000, 'pt-BR')).toEqual({
            text: 'Você gastou R$ 1.840,00 na semana passada. Sua média por semana é R$ 1.500,00.',
            path: '/spending'
        });
        expect(weekSpentLine(184_000, 150_000, 'en')?.text).toBe('You spent R$1,840.00 last week. Your weekly average is R$1,500.00.');
        expect(weekOutlierLine('Delivery', 31_000, 15_000, 'pt-BR').text).toBe(
            'Delivery foi o que mais fugiu: R$ 310,00, contra R$ 150,00 de costume.'
        );
        expect(weekOutlierLine('Delivery', 31_000, 15_000, 'en').text).toBe(
            'Delivery strayed the most: R$310.00, against a usual R$150.00.'
        );
    });

    it('sem média escreve só o gasto; sem gasto não há linha', () => {
        expect(weekSpentLine(184_000, null, 'pt-BR')?.text).toBe('Você gastou R$ 1.840,00 na semana passada.');
        expect(weekSpentLine(0, 150_000, 'pt-BR')).toBeNull();
    });
});
