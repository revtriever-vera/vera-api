import { canonicalInstitutionKey } from './bank-institutions';
import { AccountHint, NewAccountKind } from './statement-import.types';

export interface SuggestionCandidate {
    readonly id: string;
    readonly kind: string;
    readonly institutionName: string | null;
    readonly numberLast4: string | null;
}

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

function matchesBase(hint: AccountHint, institution: string, candidate: SuggestionCandidate): boolean {
    if (!ofInstitution(institution, candidate)) {
        return false;
    }
    return hint.numberLast4 === null || candidate.numberLast4 === hint.numberLast4;
}

function filterByKind(candidates: readonly SuggestionCandidate[], statementKind: NewAccountKind | null): readonly SuggestionCandidate[] {
    if (isUnknownKind(statementKind)) {
        return candidates;
    }
    const exact: SuggestionCandidate[] = candidates.filter((candidate: SuggestionCandidate): boolean => candidate.kind === statementKind);
    if (exact.length > 0) {
        return exact;
    }
    return candidates.filter((candidate: SuggestionCandidate): boolean => candidate.kind === OTHER_KIND);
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
    const matching: SuggestionCandidate[] = candidates.filter((candidate: SuggestionCandidate): boolean =>
        matchesBase(hint, institution, candidate)
    );
    const found: readonly SuggestionCandidate[] = filterByKind(matching, statementKind);
    return found.length === 1 ? (found[0]?.id ?? null) : null;
}
