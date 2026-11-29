import type { NetWorthItemView, NetWorthOverview } from '../../../net-worth/services/net-worth-reader.service';
import { AppLocale } from '../../../../shared/i18n/locale';
import { NET_WORTH_SCREEN } from '../help/help-entries-net-worth';
import {
    AiNetWorthContext,
    AiNetWorthItemEntry,
    AiNetWorthPage,
    AiUnknownValue,
    AiUnknownValueReason,
    BuiltContext
} from './ai-context.types';
import { citeDate } from './benchmarks.context';
import { ContextFacts } from './context-facts';
import { ContextKeys } from './context-keys';
import { netWorthKindLabel } from './default-labels';

export const NET_WORTH_CONTEXT_MAX_ITEMS: number = 30;

export type NetWorthContextItem = NetWorthItemView & { readonly estimatedMinor?: number | null };

export interface NetWorthContextSource extends Omit<NetWorthOverview, 'items'> {
    readonly items: readonly NetWorthContextItem[];
}

function countsOn(item: NetWorthContextItem, asOf: string): boolean {
    return item.endedOn === null || item.endedOn > asOf;
}

function isEstimated(item: NetWorthContextItem): boolean {
    return item.estimatedMinor !== undefined && item.estimatedMinor !== null;
}

function itemEntry(
    item: NetWorthContextItem,
    source: NetWorthContextSource,
    keys: ContextKeys,
    facts: ContextFacts,
    locale: AppLocale
): AiNetWorthItemEntry {
    const tipo: string = netWorthKindLabel(item.kind, locale);
    citeDate(item.valueDate, facts);
    return {
        chave: keys.assign({ kind: 'bem', systemKey: null, realName: item.name ?? tipo, defaultLabel: null }).chave,
        tipo,
        lado: item.side === 'debt' ? 'deve' : 'tem',
        valor: source.missingRate ? null : facts.money(item.valueMinor),
        informado_em: item.valueDate,
        desatualizado: item.stale,
        estimado: isEstimated(item)
    };
}

function largestFirst(left: NetWorthContextItem, right: NetWorthContextItem): number {
    return right.valueMinor - left.valueMinor;
}

function activeItemsOf(source: NetWorthContextSource): readonly NetWorthContextItem[] {
    const active: NetWorthContextItem[] = source.items.filter((item: NetWorthContextItem): boolean => countsOn(item, source.asOf));
    const kept: ReadonlySet<NetWorthContextItem> = new Set([...active].sort(largestFirst).slice(0, NET_WORTH_CONTEXT_MAX_ITEMS));
    return active.filter((item: NetWorthContextItem): boolean => kept.has(item));
}

function unknownOf(source: NetWorthContextSource, activeItems: number, facts: ContextFacts): AiUnknownValue | null {
    const quotes: number = source.investments.included ? source.investments.missingQuotes : 0;
    const rated: number = source.missingRate ? activeItems : 0;
    if (quotes + rated === 0) {
        return null;
    }
    const motivos: AiUnknownValueReason[] = [
        ...(quotes > 0 ? ['sem_cotacao' as const] : []),
        ...(rated > 0 ? ['sem_cambio' as const] : [])
    ];
    return { ativos: facts.count(quotes + rated), motivos };
}

function pageOf(locale: AppLocale): AiNetWorthPage {
    return { tela: locale === 'pt-BR' ? NET_WORTH_SCREEN.pt : NET_WORTH_SCREEN.en, link: NET_WORTH_SCREEN.path };
}

export function buildNetWorthContext(source: NetWorthContextSource, locale: AppLocale): BuiltContext<AiNetWorthContext> {
    const facts: ContextFacts = new ContextFacts(locale, source.baseCurrency);
    const keys: ContextKeys = new ContextKeys();
    const active: readonly NetWorthContextItem[] = activeItemsOf(source);
    const invested: number = source.investments.included ? source.investments.valueMinor : 0;
    const unknown: AiUnknownValue | null = unknownOf(source, active.length, facts);
    const known: Omit<AiNetWorthContext, 'sem_valor'> = {
        moeda_base: source.baseCurrency,
        data: source.asOf,
        patrimonio_liquido: facts.money(source.netMinor),
        o_que_tem: facts.money(invested + source.assetsMinor),
        total_investido: source.investments.included ? facts.money(invested) : null,
        bens_informados: facts.money(source.assetsMinor),
        o_que_deve: facts.money(source.debtsMinor),
        itens: active.map((item: NetWorthContextItem): AiNetWorthItemEntry => itemEntry(item, source, keys, facts, locale)),
        sem_itens: active.length === 0,
        onde_informar: pageOf(locale)
    };
    const payload: AiNetWorthContext = unknown === null ? known : { ...known, sem_valor: unknown };
    return { payload, numbers: facts.numbers(), keys: keys.all() };
}
