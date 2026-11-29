import { DecimalUtil } from '../../../shared/utils/decimal.util';
import {
    INCOME_MIN_AVERAGE_MONTHS,
    INCOME_MONTH_SOURCES,
    INCOME_STATES,
    INCOME_WINDOW_MONTHS,
    SustainIncome,
    SustainIncomeInput,
    SustainIncomeMonthInput,
    SustainIncomeSources,
    SustainIncomeSpendingInput
} from './sustain-income.types';
import { BPS_BASE } from './sustain.types';

function indexOf(month: string): number {
    return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
}

function monthOf(index: number): string {
    return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** Meses fechados com proventos a ler, do mais antigo ao mais recente: até 12 antes de `currentMonth`, a partir de `firstMonth`. */
export function incomeWindow(currentMonth: string, firstMonth: string | null): string[] {
    if (firstMonth === null) {
        return [];
    }
    const last: number = indexOf(currentMonth) - 1;
    const first: number = Math.max(indexOf(firstMonth), last - INCOME_WINDOW_MONTHS + 1);
    return Array.from({ length: Math.max(0, last - first + 1) }, (_: unknown, offset: number): string => monthOf(first + offset));
}

function positive(value: number | null): number | null {
    return value !== null && value > 0 ? value : null;
}

function floorDiv(numerator: number, denominator: number): number {
    return DecimalUtil.of(numerator).div(denominator).floor().toNumber();
}

function sourcesOf(months: readonly SustainIncomeMonthInput[]): SustainIncomeSources {
    const counted: readonly SustainIncomeMonthInput[] = months.filter((month: SustainIncomeMonthInput): boolean => month.hasIncome);
    return {
        operations: counted.filter((month: SustainIncomeMonthInput): boolean => month.source === INCOME_MONTH_SOURCES.operations).length,
        ledger: counted.filter((month: SustainIncomeMonthInput): boolean => month.source === INCOME_MONTH_SOURCES.ledger).length
    };
}

function sumOf(months: readonly SustainIncomeMonthInput[], valueOf: (month: SustainIncomeMonthInput) => number): number {
    return months.reduce((total: number, month: SustainIncomeMonthInput): number => total + valueOf(month), 0);
}

const NO_HISTORY: Omit<SustainIncome, 'groceriesAverageMinor'> = {
    state: INCOME_STATES.noHistory,
    months: 0,
    fromMonth: null,
    toMonth: null,
    totalMinor: null,
    monthlyAverageMinor: null,
    fixedCoverageBps: null,
    groceriesMonths: null,
    excludedCount: 0,
    sources: { operations: 0, ledger: 0 }
};

type IncomeFigures = Pick<SustainIncome, 'monthlyAverageMinor' | 'fixedCoverageBps' | 'groceriesMonths'>;

function figuresOf(totalMinor: number, months: number, spending: SustainIncomeSpendingInput | null): IncomeFigures {
    if (months < INCOME_MIN_AVERAGE_MONTHS) {
        return { monthlyAverageMinor: null, fixedCoverageBps: null, groceriesMonths: null };
    }
    const monthlyAverageMinor: number = floorDiv(totalMinor, months);
    const fixed: number | null = positive(spending?.fixedAverageMinor ?? null);
    const groceries: number | null = positive(spending?.groceriesAverageMinor ?? null);
    return {
        monthlyAverageMinor,
        fixedCoverageBps: fixed === null ? null : floorDiv(monthlyAverageMinor * BPS_BASE, fixed),
        groceriesMonths: groceries === null ? null : floorDiv(totalMinor, groceries)
    };
}

/**
 * Proventos dos meses fechados da janela: total, média (total ÷ meses, para baixo), cobertura dos fixos (média ÷ média dos fixos, para
 * baixo, em pontos-base) e meses de mercado (total ÷ média de Mercado, para baixo). Com menos de 6 meses, só o total.
 */
export function computeIncome(input: SustainIncomeInput, spending: SustainIncomeSpendingInput | null): SustainIncome {
    const groceriesAverageMinor: number | null = positive(spending?.groceriesAverageMinor ?? null);
    const months: readonly SustainIncomeMonthInput[] = input.months;
    const first: SustainIncomeMonthInput | undefined = months[0];
    const last: SustainIncomeMonthInput | undefined = months.at(-1);
    if (first === undefined || last === undefined) {
        return { ...NO_HISTORY, groceriesAverageMinor };
    }
    const totalMinor: number = sumOf(months, (month: SustainIncomeMonthInput): number => month.amountMinor);
    return {
        state: months.length < INCOME_MIN_AVERAGE_MONTHS ? INCOME_STATES.shortHistory : INCOME_STATES.ready,
        months: months.length,
        fromMonth: first.month,
        toMonth: last.month,
        totalMinor,
        ...figuresOf(totalMinor, months.length, spending),
        groceriesAverageMinor,
        excludedCount: sumOf(months, (month: SustainIncomeMonthInput): number => month.excludedCount),
        sources: sourcesOf(months)
    };
}
