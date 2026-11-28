import type { ContributionSuggestion } from '../../../contribution/services/contribution-planner.service';
import { unknownValuesOf } from '../../../portfolio/services/portfolio-snapshot.service';
import type { ClassSummary, Holding, PortfolioSnapshot, UnknownValues } from '../../../portfolio/services/portfolio-snapshot.service';
import { AppLocale } from '../../../../shared/i18n/locale';
import { AiClassEntry, AiClassStatus, AiPlannedContribution, AiPortfolioContext, AiUnknownValue, BuiltContext } from './ai-context.types';
import { ContextFacts } from './context-facts';
import { ContextKeys } from './context-keys';
import { defaultClassLabel } from './default-labels';
import { aiUnknownValueOf } from './unknown-value.context';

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
}

type ClassShare = Pick<AiClassEntry, 'atual' | 'situacao'>;

function shareOf(input: ClassInput, facts: ContextFacts): ClassShare {
    if (input.unknown !== null && input.item.valueMinor === 0) {
        return { atual: null, situacao: null };
    }
    return { atual: facts.percent(input.item.shareBps), situacao: SITUATION_BY_STATUS[input.item.status] ?? 'dentro' };
}

function classEntry(input: ClassInput, keys: ContextKeys, facts: ContextFacts, locale: AppLocale): Keyed {
    const { item }: ClassInput = input;
    const defaultLabel: string | null = defaultClassLabel(item.systemKey, locale);
    const unknown: AiUnknownValue | null = aiUnknownValueOf(input.unknown, facts);
    const entry: AiClassEntry = {
        ...keys.assign({ kind: 'cls', systemKey: item.systemKey, realName: item.displayName, defaultLabel }),
        ...shareOf(input, facts),
        meta: facts.percent(item.targetBps)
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
    return snapshot.classes.map((item: ClassSummary): ClassInput => ({ item, unknown: unknownValuesOf(byClass.get(item.classId) ?? []) }));
}

function plannedOf(contribution: ContributionSuggestion, keyed: readonly Keyed[], facts: ContextFacts): AiPlannedContribution {
    const keyByClass: ReadonlyMap<string, string> = new Map<string, string>(
        keyed.map((item: Keyed): [string, string] => [item.classId, item.entry.chave])
    );
    return {
        total: facts.money(contribution.amountMinor),
        por_classe: contribution.classes
            .filter((item): boolean => keyByClass.has(item.classId))
            .map((item): { chave: string; valor: string } => ({
                chave: keyByClass.get(item.classId) ?? '',
                valor: facts.money(item.amountMinor)
            }))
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
