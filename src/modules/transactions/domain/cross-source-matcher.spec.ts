import { describe, expect, it } from 'vitest';
import { addDays, daysBetween } from './calendar';
import { MatchCandidate, MatchSubject, matchCrossSource } from './cross-source-matcher';
import { MAX_CROSS_SOURCE_DAYS } from './transactions.types';

function candidate(id: string, date: string, amountMinor: number, createdAt: string = '2026-10-01T10:00:00.000Z'): MatchCandidate {
    return { id, amountMinor, date, createdAt: new Date(createdAt) };
}

function bruteForceBest(subjects: readonly MatchSubject[], candidates: readonly MatchCandidate[]): { pairs: number; distance: number } {
    let bestPairs: number = 0;
    let bestDistance: number = 0;
    const used: boolean[] = new Array<boolean>(candidates.length).fill(false);

    function search(index: number, pairs: number, distance: number): void {
        if (index === subjects.length) {
            if (pairs > bestPairs || (pairs === bestPairs && distance < bestDistance)) {
                bestPairs = pairs;
                bestDistance = distance;
            }
            return;
        }
        search(index + 1, pairs, distance);
        const subject: MatchSubject | undefined = subjects[index];
        if (subject === undefined) {
            return;
        }
        for (let col: number = 0; col < candidates.length; col += 1) {
            const target: MatchCandidate | undefined = candidates[col];
            if (used[col] === true || target === undefined || target.amountMinor !== subject.amountMinor) {
                continue;
            }
            const gap: number = daysBetween(subject.date, target.date);
            if (gap <= MAX_CROSS_SOURCE_DAYS) {
                used[col] = true;
                search(index + 1, pairs + 1, distance + gap);
                used[col] = false;
            }
        }
    }

    search(0, 0, 0);
    return { pairs: bestPairs, distance: bestDistance };
}

function nextSeed(state: number): number {
    return (state * 1_664_525 + 1_013_904_223) >>> 0;
}

function summarizeMatches(
    subjects: readonly MatchSubject[],
    matched: readonly (MatchCandidate | null)[]
): { pairs: number; distance: number } {
    const seen: Set<string> = new Set<string>();
    let pairs: number = 0;
    let distance: number = 0;
    for (let index: number = 0; index < subjects.length; index += 1) {
        const chosen: MatchCandidate | null | undefined = matched[index];
        if (chosen !== null && chosen !== undefined) {
            expect(seen.has(chosen.id)).toBe(false);
            seen.add(chosen.id);
            const gap: number = daysBetween(subjects[index]!.date, chosen.date);
            expect(gap).toBeLessThanOrEqual(MAX_CROSS_SOURCE_DAYS);
            pairs += 1;
            distance += gap;
        }
    }
    return { pairs, distance };
}

describe('matchCrossSource', () => {
    it('mesmo valor com data +1 casa e com data +2 não casa', () => {
        const candidates: MatchCandidate[] = [candidate('a', '2026-09-10', -5000)];

        expect(matchCrossSource([{ amountMinor: -5000, date: '2026-09-12' }], candidates)).toEqual([null]);
        expect(matchCrossSource([{ amountMinor: -5000, date: '2026-09-11' }], candidates)[0]?.id).toBe('a');
    });

    it('valor diferente nunca casa', () => {
        const candidates: MatchCandidate[] = [candidate('a', '2026-09-10', -5000)];

        expect(
            matchCrossSource(
                [
                    { amountMinor: -5001, date: '2026-09-10' },
                    { amountMinor: 5000, date: '2026-09-10' }
                ],
                candidates
            )
        ).toEqual([null, null]);
    });

    it('com duas candidatas vence a de data mais próxima', () => {
        const candidates: MatchCandidate[] = [candidate('far', '2026-09-09', -5000), candidate('near', '2026-09-10', -5000)];

        expect(matchCrossSource([{ amountMinor: -5000, date: '2026-09-10' }], candidates)[0]?.id).toBe('near');
    });

    it('no empate de data vence a mais antiga e, persistindo, o menor id', () => {
        const older: MatchCandidate[] = [
            candidate('new', '2026-09-10', -5000, '2026-10-02T10:00:00.000Z'),
            candidate('old', '2026-09-10', -5000, '2026-10-01T10:00:00.000Z')
        ];
        const sameAge: MatchCandidate[] = [candidate('b', '2026-09-10', -5000), candidate('a', '2026-09-10', -5000)];

        expect(matchCrossSource([{ amountMinor: -5000, date: '2026-09-10' }], older)[0]?.id).toBe('old');
        expect(matchCrossSource([{ amountMinor: -5000, date: '2026-09-10' }], sameAge)[0]?.id).toBe('a');
    });

    it('duas compras iguais no mesmo dia casam uma a uma e a sobra não tem par', () => {
        const candidates: MatchCandidate[] = [candidate('a', '2026-09-10', -5000), candidate('b', '2026-09-10', -5000)];
        const subjects: MatchSubject[] = [
            { amountMinor: -5000, date: '2026-09-10' },
            { amountMinor: -5000, date: '2026-09-10' },
            { amountMinor: -5000, date: '2026-09-10' }
        ];

        const matched = matchCrossSource(subjects, candidates);

        expect(matched.map((item) => item?.id ?? null)).toEqual(['a', 'b', null]);
    });

    it('prioriza maior número de pares em vez do pareamento guloso pela data mais próxima nas duas ordens', () => {
        const bankFirst: MatchCandidate[] = [candidate('cafe-banco', '2026-09-10', -5000), candidate('mercado-banco', '2026-09-11', -5000)];
        const ofxMatches = matchCrossSource(
            [
                { amountMinor: -5000, date: '2026-09-11' },
                { amountMinor: -5000, date: '2026-09-12' }
            ],
            bankFirst
        );

        expect(ofxMatches.map((matched) => matched?.id ?? null)).toEqual(['cafe-banco', 'mercado-banco']);

        const ofxFirst: MatchCandidate[] = [candidate('cafe-ofx', '2026-09-11', -5000), candidate('mercado-ofx', '2026-09-12', -5000)];
        const bankMatches = matchCrossSource(
            [
                { amountMinor: -5000, date: '2026-09-10' },
                { amountMinor: -5000, date: '2026-09-11' }
            ],
            ofxFirst
        );

        expect(bankMatches.map((matched) => matched?.id ?? null)).toEqual(['cafe-ofx', 'mercado-ofx']);
    });

    it('quando o número de pares empata, vence a menor soma de distâncias', () => {
        const candidates: MatchCandidate[] = [candidate('banco-10', '2026-09-10', -5000)];
        const matches = matchCrossSource(
            [
                { amountMinor: -5000, date: '2026-09-09' },
                { amountMinor: -5000, date: '2026-09-10' }
            ],
            candidates
        );

        expect(matches.map((matched) => matched?.id ?? null)).toEqual([null, 'banco-10']);
    });

    it('bate com a força bruta em casos pequenos gerados de forma determinística', () => {
        let seed: number = 42;
        const pick = (limit: number): number => {
            seed = nextSeed(seed);
            return seed % limit;
        };

        for (let trial: number = 0; trial < 200; trial += 1) {
            const subjectCount: number = pick(6);
            const candidateCount: number = pick(6);
            const subjects: MatchSubject[] = Array.from({ length: subjectCount }, () => ({
                amountMinor: -5000,
                date: addDays('2026-09-01', pick(5))
            }));
            const candidates: MatchCandidate[] = Array.from({ length: candidateCount }, (_, index: number) =>
                candidate(`c-${String(index)}`, addDays('2026-09-01', pick(5)), -5000)
            );

            const matched = matchCrossSource(subjects, candidates);

            expect(summarizeMatches(subjects, matched)).toEqual(bruteForceBest(subjects, candidates));
        }
    });
});
