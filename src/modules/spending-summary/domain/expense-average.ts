import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { averageWindow } from './category-average';
import { CATEGORY_KINDS, CategoryInfo, CategoryMonthNet, FLEXIBILITIES } from './spending-summary.types';

export interface ExpenseAverage {
    readonly months: readonly string[];
    readonly averageMinor: number | null;
    readonly fixedAverageMinor: number | null;
    readonly currentMonth: string;
    readonly latestMonthWithData: string | null;
}

interface CategorySets {
    readonly expenseIds: ReadonlySet<string>;
    readonly fixedIds: ReadonlySet<string>;
    readonly known: ReadonlySet<string>;
}

function idsOf(categories: readonly CategoryInfo[], keep: (category: CategoryInfo) => boolean): ReadonlySet<string> {
    return new Set<string>(categories.filter(keep).map((category: CategoryInfo): string => category.id));
}

function setsOf(categories: readonly CategoryInfo[]): CategorySets {
    return {
        expenseIds: idsOf(categories, (category: CategoryInfo): boolean => category.kind === CATEGORY_KINDS.expense),
        fixedIds: idsOf(
            categories,
            (category: CategoryInfo): boolean => category.kind === CATEGORY_KINDS.expense && category.flexibility === FLEXIBILITIES.fixed
        ),
        known: idsOf(categories, (): boolean => true)
    };
}

function expenseOfNet(net: CategoryMonthNet, sets: CategorySets): number {
    if (net.categoryId !== null && sets.expenseIds.has(net.categoryId)) {
        return net.netMinor;
    }
    return net.categoryId === null || !sets.known.has(net.categoryId) ? net.outflowMinor : 0;
}

function fixedOfNet(net: CategoryMonthNet, sets: CategorySets): number {
    return net.categoryId !== null && sets.fixedIds.has(net.categoryId) ? net.netMinor : 0;
}

function spentIn(
    months: readonly string[],
    nets: readonly CategoryMonthNet[],
    sets: CategorySets,
    valueOf: (net: CategoryMonthNet, sets: CategorySets) => number
): number {
    const window: ReadonlySet<string> = new Set<string>(months);
    let spent: number = 0;
    for (const net of nets) {
        if (window.has(net.month)) {
            spent -= valueOf(net, sets);
        }
    }
    return spent;
}

function averageOf(total: number, months: number): number {
    return DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(total).div(months));
}

function latestOf(monthsWithData: readonly string[]): string | null {
    return monthsWithData.reduce<string | null>(
        (latest: string | null, month: string): string | null => (latest === null || month > latest ? month : latest),
        null
    );
}

/**
 * Média mensal dos gastos (categorias `expense` mais o que ficou sem categoria, como no resumo) dos 3 meses fechados anteriores a
 * `currentMonth`, só com os meses que têm transação, e a média dos fixos (categorias `expense` marcadas como fixas) na mesma janela.
 * Transferência, fatura e investimento não entram.
 */
export function expenseAverage(
    currentMonth: string,
    monthsWithData: readonly string[],
    nets: readonly CategoryMonthNet[],
    categories: readonly CategoryInfo[]
): ExpenseAverage {
    const months: string[] = [...averageWindow(currentMonth, monthsWithData)].reverse();
    const latestMonthWithData: string | null = latestOf(monthsWithData);
    if (months.length === 0) {
        return { months, averageMinor: null, fixedAverageMinor: null, currentMonth, latestMonthWithData };
    }
    const sets: CategorySets = setsOf(categories);
    return {
        months,
        averageMinor: averageOf(spentIn(months, nets, sets, expenseOfNet), months.length),
        fixedAverageMinor: averageOf(spentIn(months, nets, sets, fixedOfNet), months.length),
        currentMonth,
        latestMonthWithData
    };
}
