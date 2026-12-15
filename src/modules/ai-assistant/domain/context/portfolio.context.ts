import type { ContributionSuggestion } from '../../../contribution/services/contribution-planner.service';
import { unknownValuesOf } from '../../../portfolio/services/portfolio-snapshot.service';
import type { ClassSummary, Holding, PortfolioSnapshot, UnknownValues } from '../../../portfolio/services/portfolio-snapshot.service';
import { AppLocale } from '../../../../shared/i18n/locale';
import { AiClassEntry, AiClassStatus, AiPlannedContribution, AiPortfolioContext, AiUnknownValue, BuiltContext } from './ai-context.types';
import { ContextFacts } from './context-facts';
import { ContextKeys } from './context-keys';
import { defaultClassLabel } from './default-labels';
import { aiUnknownValueOf } from './unknown-value.context';

const MINOR_PER_MAJOR: number = 100;

const SITUATION_BY_STATUS: Readonly<Record<string, AiClassStatus>> = {
    below: 'abaixo',
    within: 'dentro',
    above: 'acima'
};

interface Keyed {
    readonly entry: AiClassEntry;
    readonly classId: string;
}

interface ClassInput {
    readonly item: ClassSummary;
    readonly unknown: UnknownValues | null;
    readonly portfolioKnown: boolean;
}

type ClassShare = Pick<AiClassEntry, 'atual' | 'valor' | 'situacao'>;

function shareOf(input: ClassInput, facts: ContextFacts): ClassShare {
    if (input.unknown !== null && input.item.valueMinor === 0) {
        return { atual: null, valor: null, situacao: null };
    }
    return {
        atual: facts.percent(input.item.shareBps),
        valor: facts.money(input.item.valueMinor),
        situacao: SITUATION_BY_STATUS[input.item.status] ?? 'dentro'
    };
}

function gapOf(input: ClassInput, facts: ContextFacts): Pick<AiClassEntry, 'falta_para_meta'> {
    const whole: number = Math.round(input.item.gapMinor / MINOR_PER_MAJOR);
    return input.portfolioKnown && whole > 0 ? { falta_para_meta: facts.money(whole * MINOR_PER_MAJOR) } : {};
}

function classEntry(input: ClassInput, keys: ContextKeys, facts: ContextFacts, locale: AppLocale): Keyed {
    const { item }: ClassInput = input;
    const defaultLabel: string | null = defaultClassLabel(item.systemKey, locale);
    const unknown: AiUnknownValue | null = aiUnknownValueOf(input.unknown, facts);
    const entry: AiClassEntry = {
        ...keys.assign({ kind: 'cls', systemKey: item.systemKey, realName: item.displayName, defaultLabel }),
        ...shareOf(input, facts),
        meta: facts.percent(item.targetBps),
        ...gapOf(input, facts)
    };
    return { classId: item.classId, entry: unknown === null ? entry : { ...entry, sem_valor: unknown } };
}

function holdingsByClass(holdings: readonly Holding[]): Map<string, Holding[]> {
    const byClass: Map<string, Holding[]> = new Map<string, Holding[]>();
    for (const holding of holdings) {
        const group: Holding[] = byClass.get(holding.classId ?? '') ?? [];
        group.push(holding);
        byClass.set(holding.classId ?? '', group);
    }
    return byClass;
}

function classInputsOf(snapshot: PortfolioSnapshot): ClassInput[] {
    const byClass: Map<string, Holding[]> = holdingsByClass(snapshot.holdings);
    const portfolioKnown: boolean = unknownValuesOf(snapshot.holdings) === null;
    return snapshot.classes.map((item: ClassSummary): ClassInput => ({
        item,
        unknown: unknownValuesOf(byClass.get(item.classId) ?? []),
        portfolioKnown
    }));
}

export function wholeUnitsOf(amountsMinor: readonly number[], totalMinor: number): number[] {
    const target: number = Math.round(totalMinor / MINOR_PER_MAJOR);
    const floors: number[] = amountsMinor.map((amount: number): number => Math.floor(amount / MINOR_PER_MAJOR));
    const missing: number = target - floors.reduce((sum: number, value: number): number => sum + value, 0);
    const byRemainder: number[] = amountsMinor
        .map((_amount: number, index: number): number => index)
        .sort(
            (left: number, right: number): number =>
                ((amountsMinor[right] ?? 0) % MINOR_PER_MAJOR) - ((amountsMinor[left] ?? 0) % MINOR_PER_MAJOR) || left - right
        );
    const raised: ReadonlySet<number> = new Set<number>(byRemainder.slice(0, Math.max(0, missing)));
    return floors.map((value: number, index: number): number => (raised.has(index) ? value + 1 : value));
}

function plannedOf(contribution: ContributionSuggestion, keyed: readonly Keyed[], facts: ContextFacts): AiPlannedContribution {
    const keyByClass: ReadonlyMap<string, string> = new Map<string, string>(
        keyed.map((item: Keyed): [string, string] => [item.classId, item.entry.chave])
    );
    const whole: number[] = wholeUnitsOf(
        contribution.classes.map((item): number => item.amountMinor),
        contribution.amountMinor
    );
    return {
        total: facts.money(contribution.amountMinor),
        por_classe: contribution.classes.flatMap((item, index: number): { chave: string; valor: string }[] => {
            const chave: string | undefined = keyByClass.get(item.classId);
            return chave === undefined ? [] : [{ chave, valor: facts.money((whole[index] ?? 0) * MINOR_PER_MAJOR) }];
        })
    };
}

export function buildPortfolioContext(
    snapshot: PortfolioSnapshot,
    contribution: ContributionSuggestion | null,
    locale: AppLocale
): BuiltContext<AiPortfolioContext> {
    const facts: ContextFacts = new ContextFacts(locale, snapshot.baseCurrency);
    const keys: ContextKeys = new ContextKeys();
    const keyed: Keyed[] = classInputsOf(snapshot).map((input: ClassInput): Keyed => classEntry(input, keys, facts, locale));
    const unknown: AiUnknownValue | null = aiUnknownValueOf(unknownValuesOf(snapshot.holdings), facts);
    const known: Omit<AiPortfolioContext, 'aporte_planejado' | 'sem_valor'> = {
        moeda_base: snapshot.baseCurrency,
        total: facts.money(snapshot.totalMinor),
        exposicao_dolar_pct: facts.percent(snapshot.dollarExposure.shareBps),
        tolerancia_pp: facts.points(snapshot.toleranceBps),
        carteira_pct: keyed.map((item: Keyed): AiClassEntry => item.entry)
    };
    const base: Omit<AiPortfolioContext, 'aporte_planejado'> = unknown === null ? known : { ...known, sem_valor: unknown };
    const payload: AiPortfolioContext = contribution === null ? base : { ...base, aporte_planejado: plannedOf(contribution, keyed, facts) };
    return { payload, numbers: facts.numbers(), keys: keys.all() };
}
