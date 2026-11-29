import { describe, expect, it } from 'vitest';
import { expenseAverage } from './expense-average';
import { CategoryInfo, CategoryMonthNet } from './spending-summary.types';

function category(id: string, kind: string, flexibility: string | null = null): CategoryInfo {
    return { id, systemKey: null, name: null, icon: 'Home', kind, flexibility, position: 1 };
}

function net(month: string, categoryId: string | null, netMinor: number, outflowMinor: number = Math.min(netMinor, 0)): CategoryMonthNet {
    return { month, categoryId, netMinor, outflowMinor, outflowCount: 1, transactionCount: 1 };
}

const CATEGORIES: readonly CategoryInfo[] = [
    category('rent', 'expense', 'fixed'),
    category('food', 'expense', 'flexible'),
    category('pay', 'income'),
    category('card', 'transfer')
];

describe('expenseAverage', () => {
    it('sem mês com transação não há média', () => {
        expect(expenseAverage('2026-11', [], [], CATEGORIES)).toEqual({
            months: [],
            averageMinor: null,
            fixedAverageMinor: null,
            groceriesAverageMinor: null,
            currentMonth: '2026-11',
            latestMonthWithData: null
        });
    });

    it('média dos 3 meses fechados, só gasto: renda e transferência ficam fora, sem categoria entra', () => {
        const nets: CategoryMonthNet[] = [
            net('2026-08', 'rent', -100000),
            net('2026-09', 'rent', -200000),
            net('2026-10', 'rent', -300000),
            net('2026-10', 'pay', 900000),
            net('2026-10', 'card', -500000),
            net('2026-10', null, -30000),
            net('2026-11', 'rent', -999999)
        ];

        const result = expenseAverage('2026-11', ['2026-08', '2026-09', '2026-10', '2026-11'], nets, CATEGORIES);

        expect(result.months).toEqual(['2026-08', '2026-09', '2026-10']);
        expect(result.averageMinor).toBe(210000);
    });

    it('conta só os meses com dados e arredonda meio para cima', () => {
        const nets: CategoryMonthNet[] = [net('2026-09', 'rent', -100001), net('2026-10', 'rent', -100002)];

        const result = expenseAverage('2026-11', ['2026-09', '2026-10'], nets, CATEGORIES);

        expect(result.months).toEqual(['2026-09', '2026-10']);
        expect(result.averageMinor).toBe(100002);
    });

    it('a média dos fixos usa a mesma janela e só as categorias de gasto marcadas como fixas, sem mudar o total', () => {
        const nets: CategoryMonthNet[] = [
            net('2026-09', 'rent', -400000),
            net('2026-09', 'food', -100000),
            net('2026-10', 'rent', -400000),
            net('2026-10', 'food', -300000),
            net('2026-10', 'card', -500000),
            net('2026-11', 'rent', -999999)
        ];

        const result = expenseAverage('2026-11', ['2026-09', '2026-10', '2026-11'], nets, CATEGORIES);

        expect(result).toEqual({
            months: ['2026-09', '2026-10'],
            averageMinor: 600000,
            fixedAverageMinor: 400000,
            groceriesAverageMinor: null,
            currentMonth: '2026-11',
            latestMonthWithData: '2026-11'
        });
    });

    it('só o mês corrente tem transação: sem média, com o mês mais recente informado', () => {
        const result = expenseAverage('2026-11', ['2026-11'], [net('2026-11', 'rent', -100000)], CATEGORIES);

        expect(result).toMatchObject({ months: [], averageMinor: null, fixedAverageMinor: null, latestMonthWithData: '2026-11' });
    });

    it('meses fora da janela não entram na média, mas contam como o mês mais recente com dados', () => {
        const result = expenseAverage('2026-11', ['2026-03', '2026-04'], [net('2026-04', 'rent', -100000)], CATEGORIES);

        expect(result).toMatchObject({ months: [], averageMinor: null, latestMonthWithData: '2026-04' });
    });

    it('a média de Mercado é a média por categoria do resumo, na mesma janela, com o mês sem compra contando zero', () => {
        const groceries: CategoryInfo = { ...category('market', 'expense', 'flexible'), systemKey: 'groceries' };
        const nets: CategoryMonthNet[] = [
            net('2026-08', 'market', -100000),
            net('2026-08', 'rent', -1000),
            net('2026-09', 'rent', -1000),
            net('2026-10', 'market', -200001),
            net('2026-10', 'market', 1000),
            net('2026-11', 'market', -999999)
        ];

        const result = expenseAverage('2026-11', ['2026-08', '2026-09', '2026-10', '2026-11'], nets, [...CATEGORIES, groceries]);

        expect(result.groceriesAverageMinor).toBe(99667);
    });
});
