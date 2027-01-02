import { HoldingClassRef, HoldingGroupInput, InvestmentGroup } from './holding-groups.types';

const GROUP_BY_CLASS_KEY: Readonly<Record<string, InvestmentGroup>> = {
    rf_pos: 'fixed_income',
    rf_pre: 'fixed_income',
    rf_ipca: 'fixed_income',
    acoes_br: 'stocks',
    fii: 'real_estate_funds',
    acoes_eua: 'international',
    reits: 'international',
    cripto: 'crypto'
};

const GROUP_BY_TYPE_GROUP: Readonly<Record<string, InvestmentGroup>> = {
    fixed_income: 'fixed_income',
    tesouro: 'fixed_income',
    acoes_br: 'stocks',
    fii: 'real_estate_funds',
    acoes_eua: 'international',
    reits: 'international',
    cripto: 'crypto',
    fundos: 'fixed_income'
};

function groupFromKey(key: string | null): InvestmentGroup | null {
    if (key === null) {
        return null;
    }
    return GROUP_BY_CLASS_KEY[key] ?? null;
}

function groupFromAliases(aliasKeys: readonly string[]): InvestmentGroup | null {
    const groups: Set<InvestmentGroup> = new Set<InvestmentGroup>();
    for (const key of aliasKeys) {
        const mapped: InvestmentGroup | undefined = GROUP_BY_CLASS_KEY[key];
        if (mapped !== undefined) {
            groups.add(mapped);
        }
    }
    return groups.size === 1 ? ([...groups][0] ?? null) : null;
}

export function resolveClassGroup(assigned: HoldingClassRef | null): InvestmentGroup | null {
    if (assigned === null) {
        return null;
    }
    return groupFromKey(assigned.systemKey) ?? groupFromAliases(assigned.aliasKeys);
}

export function resolveHoldingGroup(input: HoldingGroupInput): InvestmentGroup {
    const fromClass: InvestmentGroup | null = resolveClassGroup(input.assignedClass);
    if (fromClass !== null) {
        return fromClass;
    }
    const suggested: InvestmentGroup | null = groupFromKey(input.suggestedClassKey);
    if (suggested !== null) {
        return suggested;
    }
    return GROUP_BY_TYPE_GROUP[input.typeGroup] ?? 'fixed_income';
}
