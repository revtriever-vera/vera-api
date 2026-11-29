import { DecimalUtil } from '../../../shared/utils/decimal.util';
import { MONTHS_PER_YEAR, SUSTAIN_CURRENCY } from './sustain.types';
import {
    CategoryMonthNet,
    Contribution,
    CONTRIBUTION_SOURCES,
    ContributionCandidate,
    CONTRIBUTION_OPERATION_KINDS,
    ContributionOperation,
    DetectedContribution,
    MIN_OPERATIONS_HISTORY_MONTHS,
    OPERATIONS_WINDOW_MONTHS
} from './sustain-projection.types';

const NO_CONTRIBUTION: DetectedContribution = { monthlyMinor: 0, source: CONTRIBUTION_SOURCES.none, months: null, excludedCount: 0 };

export function addMonths(month: string, delta: number): string {
    const index: number = Number(month.slice(0, 4)) * MONTHS_PER_YEAR + Number(month.slice(5, 7)) - 1 + delta;
    const year: number = Math.floor(index / MONTHS_PER_YEAR);
    return `${String(year).padStart(4, '0')}-${String((index % MONTHS_PER_YEAR) + 1).padStart(2, '0')}`;
}

export function monthsBetween(from: string, to: string): number {
    const index = (month: string): number => Number(month.slice(0, 4)) * MONTHS_PER_YEAR + Number(month.slice(5, 7));
    return index(to) - index(from);
}

export function operationsWindow(currentMonth: string): readonly string[] {
    return Array.from({ length: OPERATIONS_WINDOW_MONTHS }, (_: unknown, index: number): string =>
        addMonths(currentMonth, index - OPERATIONS_WINDOW_MONTHS)
    );
}

function inBrl(operation: ContributionOperation, minor: number): number | null {
    if (operation.currency === SUSTAIN_CURRENCY) {
        return minor;
    }
    if (operation.grossBrlMinor === null || operation.grossMinor === 0) {
        return null;
    }
    return DecimalUtil.roundHalfUpToInteger(DecimalUtil.of(minor).mul(operation.grossBrlMinor).div(operation.grossMinor));
}

function tradeFlowOf(operation: ContributionOperation): number | null {
    const gross: number | null = inBrl(operation, operation.grossMinor);
    const fees: number | null = inBrl(operation, operation.feesMinor);
    if (gross === null || fees === null) {
        return null;
    }
    return operation.kind === CONTRIBUTION_OPERATION_KINDS.buy ? gross + fees : -(gross - fees);
}

function incomeFlowOf(operation: ContributionOperation): number | null {
    const gross: number | null = inBrl(operation, operation.grossMinor);
    const withheld: number | null = inBrl(operation, operation.withheldTaxMinor ?? 0);
    return gross === null || withheld === null ? null : -(gross - withheld);
}

function flowOf(operation: ContributionOperation): number | null | undefined {
    if (operation.kind === CONTRIBUTION_OPERATION_KINDS.income) {
        return incomeFlowOf(operation);
    }
    const isTrade: boolean = operation.kind === CONTRIBUTION_OPERATION_KINDS.buy || operation.kind === CONTRIBUTION_OPERATION_KINDS.sell;
    return isTrade && operation.appliedToPosition ? tradeFlowOf(operation) : undefined;
}

/**
 * Aporte médio pelo histórico importado: compras (bruto + taxas) menos vendas (bruto − taxas) menos proventos líquidos do imposto retido,
 * nos 12 meses fechados, dividido pelos meses fechados desde a primeira operação da conta (até 12), para baixo. Linha em outra moeda sem
 * valor em reais fica de fora e é contada. Nulo com menos de 3 meses de história.
 */
export function operationsCandidate(
    operations: readonly ContributionOperation[],
    firstTradeMonth: string | null,
    currentMonth: string
): ContributionCandidate | null {
    if (firstTradeMonth === null) {
        return null;
    }
    const months: number = Math.min(OPERATIONS_WINDOW_MONTHS, monthsBetween(firstTradeMonth, currentMonth));
    if (months < MIN_OPERATIONS_HISTORY_MONTHS) {
        return null;
    }
    let net: number = 0;
    let excludedCount: number = 0;
    for (const operation of operations) {
        const flow: number | null | undefined = flowOf(operation);
        excludedCount += flow === null ? 1 : 0;
        net += flow ?? 0;
    }
    return { monthlyMinor: DecimalUtil.of(net).div(months).floor().toNumber(), months, excludedCount };
}

/**
 * Aporte médio pelas saídas líquidas para a categoria de sistema Investimentos (aplicações menos resgates), nos meses da média de gastos,
 * dividido por esses meses, para baixo. Nulo sem a categoria ou sem meses.
 */
export function spendingTransfersCandidate(
    nets: readonly CategoryMonthNet[],
    investmentsCategoryId: string | null,
    months: readonly string[]
): ContributionCandidate | null {
    if (investmentsCategoryId === null || months.length === 0) {
        return null;
    }
    const window: ReadonlySet<string> = new Set<string>(months);
    let outflow: number = 0;
    for (const net of nets) {
        outflow -= net.categoryId === investmentsCategoryId && window.has(net.month) ? net.netMinor : 0;
    }
    return { monthlyMinor: DecimalUtil.of(outflow).div(months.length).floor().toNumber(), months: months.length, excludedCount: 0 };
}

function positive(candidate: ContributionCandidate | null): candidate is ContributionCandidate {
    return candidate !== null && candidate.monthlyMinor > 0;
}

export function detectContribution(
    operations: ContributionCandidate | null,
    spendingTransfers: ContributionCandidate | null
): DetectedContribution {
    if (positive(operations)) {
        return { ...operations, source: CONTRIBUTION_SOURCES.operations };
    }
    if (positive(spendingTransfers)) {
        return { ...spendingTransfers, source: CONTRIBUTION_SOURCES.spendingTransfers };
    }
    return NO_CONTRIBUTION;
}

export function chooseContribution(
    simulatedMinor: number | null,
    informedMinor: number | null,
    detected: DetectedContribution
): Contribution {
    if (simulatedMinor !== null) {
        return { monthlyMinor: simulatedMinor, source: CONTRIBUTION_SOURCES.simulated, months: null };
    }
    if (informedMinor !== null) {
        return { monthlyMinor: informedMinor, source: CONTRIBUTION_SOURCES.informed, months: null };
    }
    return { monthlyMinor: detected.monthlyMinor, source: detected.source, months: detected.months };
}

export function firstDayOf(month: string): string {
    return `${month}-01`;
}

export function lastDayOf(month: string): string {
    const last: Date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
    return last.toISOString().slice(0, 10);
}
