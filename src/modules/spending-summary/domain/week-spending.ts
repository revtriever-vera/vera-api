import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { averageWindow, categoryAverage } from './category-average';
import { expenseAverage } from './expense-average';
import { CATEGORY_KINDS, CategoryInfo, CategoryMonthNet } from './spending-summary.types';

export const WEEKS_PER_MONTH: string = '4.345';
export const OUTLIER_MIN_DIFF_MINOR: number = 5000;
const OUTLIER_RATIO_NUMERATOR: number = 3;
const OUTLIER_RATIO_DENOMINATOR: number = 2;

export interface WeekCategoryNet {
    readonly categoryId: string | null;
    readonly netMinor: number;
    readonly outflowMinor: number;
}

export interface WeekSpendingInput {
    readonly currentMonth: string;
    readonly week: readonly WeekCategoryNet[];
    readonly months: readonly CategoryMonthNet[];
    readonly monthsWithData: readonly string[];
    readonly categories: readonly CategoryInfo[];
}

export interface WeekOutlier {
    readonly category: CategoryInfo;
    readonly spentMinor: number;
    readonly usualMinor: number;
}

export interface WeekSpending {
    readonly spentMinor: number;
    readonly weeklyAverageMinor: number | null;
    readonly outlier: WeekOutlier | null;
}

function negate(value: number): number {
    return 0 - value;
}

function weeklyOf(monthlyMinor: number): number {
    return DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(monthlyMinor).div(WEEKS_PER_MONTH));
}

function expenseIdsOf(categories: readonly CategoryInfo[]): ReadonlySet<string> {
    return new Set<string>(
        categories.filter((category: CategoryInfo): boolean => category.kind === CATEGORY_KINDS.expense).map((category) => category.id)
    );
}

function spentOfNet(net: WeekCategoryNet, expenseIds: ReadonlySet<string>, known: ReadonlySet<string>): number {
    if (net.categoryId !== null && expenseIds.has(net.categoryId)) {
        return negate(net.netMinor);
    }
    return net.categoryId === null || !known.has(net.categoryId) ? negate(net.outflowMinor) : 0;
}

function spentOf(nets: readonly WeekCategoryNet[], categories: readonly CategoryInfo[]): number {
    const expenseIds: ReadonlySet<string> = expenseIdsOf(categories);
    const known: ReadonlySet<string> = new Set<string>(categories.map((category: CategoryInfo): string => category.id));
    return nets.reduce((sum: number, net: WeekCategoryNet): number => sum + spentOfNet(net, expenseIds, known), 0);
}

function isOutlier(spentMinor: number, usualMinor: number): boolean {
    return (
        usualMinor > 0 &&
        spentMinor * OUTLIER_RATIO_DENOMINATOR >= usualMinor * OUTLIER_RATIO_NUMERATOR &&
        spentMinor - usualMinor > OUTLIER_MIN_DIFF_MINOR
    );
}

interface Ledgers {
    readonly week: ReadonlyMap<string, number>;
    readonly months: ReadonlyMap<string, number>;
}

function candidateOf(category: CategoryInfo, window: readonly string[], ledgers: Ledgers): WeekOutlier | null {
    const spentMinor: number = negate(ledgers.week.get(category.id) ?? 0);
    const history: number[] = window.map((month: string): number => negate(ledgers.months.get(`${month}|${category.id}`) ?? 0));
    const average: number | null = categoryAverage(spentMinor, history).averageMinor;
    const usualMinor: number = average === null ? 0 : weeklyOf(average);
    return isOutlier(spentMinor, usualMinor) ? { category, spentMinor, usualMinor } : null;
}

function wider(best: WeekOutlier | null, candidate: WeekOutlier | null): WeekOutlier | null {
    if (candidate === null) {
        return best;
    }
    if (best === null) {
        return candidate;
    }
    const gap: number = candidate.spentMinor - candidate.usualMinor - (best.spentMinor - best.usualMinor);
    return gap > 0 || (gap === 0 && candidate.category.position < best.category.position) ? candidate : best;
}

function outlierOf(input: WeekSpendingInput, window: readonly string[]): WeekOutlier | null {
    const ledgers: Ledgers = {
        week: new Map<string, number>(input.week.map((net: WeekCategoryNet): [string, number] => [net.categoryId ?? '', net.netMinor])),
        months: new Map<string, number>(
            input.months.map((net: CategoryMonthNet): [string, number] => [`${net.month}|${net.categoryId ?? ''}`, net.netMinor])
        )
    };
    const expenses: CategoryInfo[] = input.categories.filter((category: CategoryInfo): boolean => category.kind === CATEGORY_KINDS.expense);
    return expenses.reduce<WeekOutlier | null>(
        (best: WeekOutlier | null, category: CategoryInfo): WeekOutlier | null => wider(best, candidateOf(category, window, ledgers)),
        null
    );
}

/**
 * O gasto da semana fechada (categorias `expense` mais o que ficou sem categoria, como no resumo do mês), a média por semana (a média
 * mensal dos 3 meses fechados com dado dividida por 4,345) e a categoria que mais fugiu: a de maior diferença em reais entre as que
 * gastaram pelo menos 1,5 vez a própria média semanal, com diferença acima de R$ 50,00. Transferência, fatura e investimento não entram.
 */
export function weekSpendingOf(input: WeekSpendingInput): WeekSpending {
    const window: readonly string[] = averageWindow(input.currentMonth, input.monthsWithData);
    const monthlyAverage: number | null = expenseAverage(
        input.currentMonth,
        input.monthsWithData,
        input.months,
        input.categories
    ).averageMinor;
    return {
        spentMinor: spentOf(input.week, input.categories),
        weeklyAverageMinor: monthlyAverage === null ? null : weeklyOf(monthlyAverage),
        outlier: outlierOf(input, window)
    };
}
