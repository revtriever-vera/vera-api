import { AccountHint } from './statement-import.types';

export interface SuggestionCandidate {
    readonly id: string;
    readonly kind: string;
    readonly institutionName: string | null;
    readonly numberLast4: string | null;
}

const CREDIT_CARD_KIND: string = 'credit_card';

const COMBINING_MARKS: RegExp = /\p{M}/gu;
const NON_ALPHANUMERIC: RegExp = /[^a-z0-9]/g;
const MIN_PARTIAL_LENGTH: number = 3;

function institutionKey(name: string): string {
    return name.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase().replace(NON_ALPHANUMERIC, '');
}

export function sameInstitution(left: string, right: string): boolean {
    const first: string = institutionKey(left);
    const second: string = institutionKey(right);
    const comparable: boolean = Math.min(first.length, second.length) >= MIN_PARTIAL_LENGTH;
    return comparable && (first.includes(second) || second.includes(first));
}

function ofInstitution(institution: string, candidate: SuggestionCandidate): boolean {
    return candidate.institutionName !== null && sameInstitution(candidate.institutionName, institution);
}

function matchesNumber(institution: string, numberLast4: string, candidate: SuggestionCandidate): boolean {
    return candidate.numberLast4 === numberLast4 && ofInstitution(institution, candidate);
}

function isBankAccountOf(institution: string, candidate: SuggestionCandidate): boolean {
    return candidate.kind !== CREDIT_CARD_KIND && ofInstitution(institution, candidate);
}

function matchesHint(hint: AccountHint, institution: string, candidate: SuggestionCandidate): boolean {
    if (hint.numberLast4 === null) {
        return isBankAccountOf(institution, candidate);
    }
    return matchesNumber(institution, hint.numberLast4, candidate);
}

export function suggestAccount(hint: AccountHint | null, candidates: readonly SuggestionCandidate[]): string | null {
    const institution: string | null = hint?.institution ?? null;
    if (hint === null || institution === null) {
        return null;
    }
    const found: SuggestionCandidate[] = candidates.filter((candidate: SuggestionCandidate): boolean =>
        matchesHint(hint, institution, candidate)
    );
    return found.length === 1 ? (found[0]?.id ?? null) : null;
}
