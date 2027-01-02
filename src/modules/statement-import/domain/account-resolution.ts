import { sameInstitution } from './account-suggestion';
import { AccountHint, AccountOption, NewAccountKind } from './statement-import.types';

const CASH_KIND: string = 'cash';
const CHECKING_KIND: string = 'checking';
const SAVINGS_KIND: string = 'savings';
const CREDIT_CARD_KIND: string = 'credit_card';
const OTHER_KIND: string = 'other';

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
    | { readonly kind: 'existing'; readonly account: T; readonly fillLast4: string | null }
    | { readonly kind: 'create' }
    | { readonly kind: 'ambiguous'; readonly candidates: readonly T[] };

type KindRelation = 'exact' | 'uncertain' | 'incompatible';

function isEligible(account: AccountCandidate): boolean {
    return !account.isSample && account.kind !== CASH_KIND;
}

function ofInstitution(institution: string, candidate: AccountCandidate): boolean {
    return candidate.institutionName !== null && sameInstitution(candidate.institutionName, institution);
}

function kindRelation(candidateKind: string, statementKind: NewAccountKind | null): KindRelation {
    if (statementKind === null || statementKind === OTHER_KIND) {
        return 'exact';
    }
    if (candidateKind === OTHER_KIND) {
        return 'uncertain';
    }
    if (statementKind === CREDIT_CARD_KIND) {
        return candidateKind === CREDIT_CARD_KIND ? 'exact' : 'incompatible';
    }
    return candidateKind === CHECKING_KIND || candidateKind === SAVINGS_KIND ? 'exact' : 'incompatible';
}

function compatibleWithKind<T extends AccountCandidate>(candidates: readonly T[], statementKind: NewAccountKind | null): T[] {
    return candidates.filter((candidate: T): boolean => kindRelation(candidate.kind, statementKind) !== 'incompatible');
}

function settleMatches<T extends AccountCandidate>(
    matches: readonly T[],
    statementKind: NewAccountKind | null,
    fillLast4: string | null
): AccountResolution<T> | null {
    if (matches.length === 0) {
        return null;
    }
    const only: T | undefined = matches[0];
    if (matches.length === 1 && only !== undefined && kindRelation(only.kind, statementKind) === 'exact') {
        return { kind: 'existing', account: only, fillLast4 };
    }
    return { kind: 'ambiguous', candidates: matches };
}

function unnamedFallback<T extends AccountCandidate>(
    candidates: readonly T[],
    numberLast4: string | null,
    statementCurrency: string | null
): AccountResolution<T> {
    const unnamed: T[] = candidates.filter(
        (candidate: T): boolean =>
            candidate.institutionName === null &&
            (numberLast4 === null || candidate.numberLast4 === null || candidate.numberLast4 === numberLast4) &&
            (statementCurrency === null || candidate.currency === statementCurrency)
    );
    return unnamed.length > 0 ? { kind: 'ambiguous', candidates: unnamed } : { kind: 'create' };
}

function resolveWithInstitution<T extends AccountCandidate>(
    candidates: readonly T[],
    institution: string,
    numberLast4: string | null,
    statementKind: NewAccountKind | null,
    statementCurrency: string | null
): AccountResolution<T> {
    const ofBank: T[] = candidates.filter((candidate: T): boolean => ofInstitution(institution, candidate));
    if (numberLast4 === null) {
        return settleMatches(ofBank, statementKind, null) ?? unnamedFallback(candidates, null, statementCurrency);
    }
    const exactLast4: T[] = ofBank.filter((candidate: T): boolean => candidate.numberLast4 === numberLast4);
    const exactOutcome: AccountResolution<T> | null = settleMatches(exactLast4, statementKind, null);
    if (exactOutcome !== null) {
        return exactOutcome;
    }
    const missingLast4: T[] = ofBank.filter((candidate: T): boolean => candidate.numberLast4 === null);
    return settleMatches(missingLast4, statementKind, numberLast4) ?? unnamedFallback(candidates, numberLast4, statementCurrency);
}

function resolveWithLast4Only<T extends AccountCandidate>(
    candidates: readonly T[],
    numberLast4: string,
    statementKind: NewAccountKind | null,
    statementCurrency: string | null
): AccountResolution<T> {
    const byLast4: T[] = candidates.filter((candidate: T): boolean => candidate.numberLast4 === numberLast4);
    return settleMatches(byLast4, statementKind, null) ?? unnamedFallback(candidates, numberLast4, statementCurrency);
}

function filterByCurrency<T extends AccountCandidate>(candidates: readonly T[], currency: string | null): readonly T[] {
    return currency === null ? candidates : candidates.filter((account: T): boolean => account.currency === currency);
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

export function resolveAccount<T extends AccountCandidate>(
    hint: AccountHint | null,
    statementKind: NewAccountKind | null,
    statementCurrency: string | null,
    accounts: readonly T[]
): AccountResolution<T> {
    const compatible: T[] = compatibleWithKind(
        accounts.filter((account: T): boolean => isEligible(account)),
        statementKind
    );
    const institution: string | null = hint?.institution ?? null;
    const numberLast4: string | null = hint?.numberLast4 ?? null;
    if (institution !== null) {
        return resolveWithInstitution(compatible, institution, numberLast4, statementKind, statementCurrency);
    }
    if (numberLast4 !== null) {
        return resolveWithLast4Only(compatible, numberLast4, statementKind, statementCurrency);
    }
    return settleMatches(filterByCurrency(compatible, statementCurrency), statementKind, null) ?? { kind: 'create' };
}
