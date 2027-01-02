import { sameInstitution } from './account-suggestion';
import { AccountHint, AccountOption, NewAccountKind } from './statement-import.types';

const CASH_KIND: string = 'cash';
const CREDIT_CARD_KIND: string = 'credit_card';

export interface AccountCandidate {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly institutionName: string | null;
    readonly numberLast4: string | null;
    readonly currency: string;
    readonly isSample: boolean;
}

export type AccountResolution<T extends AccountCandidate = AccountCandidate> =
    | { readonly kind: 'existing'; readonly account: T }
    | { readonly kind: 'create' }
    | { readonly kind: 'ambiguous'; readonly candidates: readonly T[] };

function isEligible(account: AccountCandidate): boolean {
    return !account.isSample && account.kind !== CASH_KIND;
}

function ofInstitution(institution: string, candidate: AccountCandidate): boolean {
    return candidate.institutionName !== null && sameInstitution(candidate.institutionName, institution);
}

function matchesKind(candidate: AccountCandidate, statementKind: NewAccountKind | null): boolean {
    if (statementKind === null || statementKind === 'other') {
        return true;
    }
    if (statementKind === CREDIT_CARD_KIND) {
        return candidate.kind === CREDIT_CARD_KIND;
    }
    return candidate.kind !== CREDIT_CARD_KIND;
}

function matchingByHint<T extends AccountCandidate>(
    candidates: readonly T[],
    institution: string | null,
    numberLast4: string | null,
    statementKind: NewAccountKind | null
): T[] {
    if (institution !== null && numberLast4 !== null) {
        return candidates.filter((candidate: T): boolean => candidate.numberLast4 === numberLast4 && ofInstitution(institution, candidate));
    }
    if (institution !== null) {
        return candidates.filter((candidate: T): boolean => ofInstitution(institution, candidate) && matchesKind(candidate, statementKind));
    }
    return candidates.filter((candidate: T): boolean => candidate.numberLast4 === numberLast4);
}

function outcomeOf<T extends AccountCandidate>(matches: readonly T[]): AccountResolution<T> {
    const only: T | undefined = matches[0];
    if (matches.length === 1 && only !== undefined) {
        return { kind: 'existing', account: only };
    }
    return matches.length > 1 ? { kind: 'ambiguous', candidates: matches } : { kind: 'create' };
}

export function toAccountOption(account: AccountCandidate): AccountOption {
    return {
        id: account.id,
        name: account.name,
        kind: account.kind,
        institutionName: account.institutionName,
        numberLast4: account.numberLast4,
        currency: account.currency
    };
}

function filterByCurrency<T extends AccountCandidate>(candidates: readonly T[], currency: string | null): readonly T[] {
    return currency === null ? candidates : candidates.filter((account: T): boolean => account.currency === currency);
}

export function resolveAccount<T extends AccountCandidate>(
    hint: AccountHint | null,
    statementKind: NewAccountKind | null,
    statementCurrency: string | null,
    accounts: readonly T[]
): AccountResolution<T> {
    const eligible: T[] = accounts.filter((account: T): boolean => isEligible(account));
    const institution: string | null = hint?.institution ?? null;
    const numberLast4: string | null = hint?.numberLast4 ?? null;
    if (institution !== null || numberLast4 !== null) {
        return outcomeOf(matchingByHint(eligible, institution, numberLast4, statementKind));
    }
    return outcomeOf(filterByCurrency(eligible, statementCurrency));
}
