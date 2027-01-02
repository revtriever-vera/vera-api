import { canonicalInstitutionKey } from './bank-institutions';
import { AccountHint, NewAccountKind } from './statement-import.types';

export interface SuggestionCandidate {
    readonly id: string;
    readonly kind: string;
    readonly institutionName: string | null;
    readonly numberLast4: string | null;
}

const CREDIT_CARD_KIND: string = 'credit_card';
const OTHER_KIND: string = 'other';

const COMBINING_MARKS: RegExp = /\p{M}/gu;
const NON_ALPHANUMERIC: RegExp = /[^a-z0-9]/g;
const MIN_PARTIAL_LENGTH: number = 3;

function institutionKey(name: string): string {
    const normalized: string = name.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase().replace(NON_ALPHANUMERIC, '');
    return canonicalInstitutionKey(normalized);
}

export function sameInstitution(left: string, right: string): boolean {
    const first: string = institutionKey(left);
    const second: string = institutionKey(right);
    if (first.length === 0 || second.length === 0) {
        return false;
    }
    if (first === second) {
        return true;
    }
    const comparable: boolean = Math.min(first.length, second.length) >= MIN_PARTIAL_LENGTH;
    return comparable && (first.includes(second) || second.includes(first));
}

function ofInstitution(institution: string, candidate: SuggestionCandidate): boolean {
    return candidate.institutionName !== null && sameInstitution(candidate.institutionName, institution);
}

function isUnknownKind(statementKind: NewAccountKind | null): boolean {
    return statementKind === null || statementKind === OTHER_KIND;
}

function matchesKind(candidate: SuggestionCandidate, statementKind: NewAccountKind | null): boolean {
    if (isUnknownKind(statementKind)) {
        return true;
    }
    return candidate.kind === statementKind || candidate.kind === OTHER_KIND;
}

function matchesHint(
    hint: AccountHint,
    institution: string,
    statementKind: NewAccountKind | null,
    candidate: SuggestionCandidate
): boolean {
    if (!ofInstitution(institution, candidate) || !matchesKind(candidate, statementKind)) {
        return false;
    }
    return hint.numberLast4 === null || candidate.numberLast4 === hint.numberLast4;
}

export function suggestAccount(
    hint: AccountHint | null,
    candidates: readonly SuggestionCandidate[],
    statementKind: NewAccountKind | null = null
): string | null {
    const institution: string | null = hint?.institution ?? null;
    if (hint === null || institution === null) {
        return null;
    }
    const found: SuggestionCandidate[] = candidates.filter((candidate: SuggestionCandidate): boolean =>
        matchesHint(hint, institution, statementKind, candidate)
    );
    const only: SuggestionCandidate | undefined = found.length === 1 ? found[0] : undefined;
    if (only === undefined || (isUnknownKind(statementKind) && only.kind === CREDIT_CARD_KIND)) {
        return null;
    }
    return only.id;
}
