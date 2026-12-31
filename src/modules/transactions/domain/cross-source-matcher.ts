import { dayNumber } from './calendar';
import { MAX_CROSS_SOURCE_DAYS } from './transactions.types';

export interface MatchCandidate {
    readonly id: string;
    readonly amountMinor: number;
    readonly date: string;
    readonly createdAt: Date;
}

export interface MatchSubject {
    readonly amountMinor: number;
    readonly date: string;
}

interface IndexedSubject {
    readonly index: number;
    readonly day: number;
}

interface IndexedCandidate<T extends MatchCandidate> {
    readonly item: T;
    readonly day: number;
}

interface MatchTable {
    readonly width: number;
    readonly pairs: Int32Array;
    readonly distance: Int32Array;
    readonly choice: Uint8Array;
}

interface CellChoice {
    readonly pairs: number;
    readonly distance: number;
    readonly action: number;
}

const SKIP_SUBJECT: number = 0;
const SKIP_CANDIDATE: number = 1;
const MATCH_PAIR: number = 2;

function compareSubjects(left: IndexedSubject, right: IndexedSubject): number {
    return left.day !== right.day ? left.day - right.day : left.index - right.index;
}

function compareCandidates<T extends MatchCandidate>(left: IndexedCandidate<T>, right: IndexedCandidate<T>): number {
    if (left.day !== right.day) {
        return left.day - right.day;
    }
    const byAge: number = left.item.createdAt.getTime() - right.item.createdAt.getTime();
    if (byAge !== 0) {
        return byAge;
    }
    return left.item.id < right.item.id ? -1 : Number(left.item.id > right.item.id);
}

function isBetter(challenger: CellChoice, incumbent: CellChoice): boolean {
    return challenger.pairs !== incumbent.pairs ? challenger.pairs > incumbent.pairs : challenger.distance < incumbent.distance;
}

function cellOf(table: MatchTable, index: number, action: number): CellChoice {
    return { pairs: table.pairs[index] ?? 0, distance: table.distance[index] ?? 0, action };
}

function pickChoice(table: MatchTable, row: number, col: number, dayDiff: number): CellChoice {
    const down: number = (row + 1) * table.width + col;
    const skipDown: CellChoice = cellOf(table, down, SKIP_SUBJECT);
    const skipRight: CellChoice = cellOf(table, row * table.width + col + 1, SKIP_CANDIDATE);
    const bestSkip: CellChoice = isBetter(skipRight, skipDown) ? skipRight : skipDown;
    if (dayDiff > MAX_CROSS_SOURCE_DAYS) {
        return bestSkip;
    }
    const base: CellChoice = cellOf(table, down + 1, MATCH_PAIR);
    const matched: CellChoice = { pairs: base.pairs + 1, distance: base.distance + dayDiff, action: MATCH_PAIR };
    return isBetter(bestSkip, matched) ? bestSkip : matched;
}

function fillRow<T extends MatchCandidate>(
    table: MatchTable,
    row: number,
    subjectDay: number,
    candidates: readonly IndexedCandidate<T>[]
): void {
    for (let col: number = candidates.length - 1; col >= 0; col -= 1) {
        const candidateDay: number = candidates[col]?.day ?? subjectDay;
        const chosen: CellChoice = pickChoice(table, row, col, Math.abs(subjectDay - candidateDay));
        const cell: number = row * table.width + col;
        table.pairs[cell] = chosen.pairs;
        table.distance[cell] = chosen.distance;
        table.choice[cell] = chosen.action;
    }
}

function buildTable<T extends MatchCandidate>(subjects: readonly IndexedSubject[], candidates: readonly IndexedCandidate<T>[]): MatchTable {
    const width: number = candidates.length + 1;
    const size: number = (subjects.length + 1) * width;
    const table: MatchTable = { width, pairs: new Int32Array(size), distance: new Int32Array(size), choice: new Uint8Array(size) };
    for (let row: number = subjects.length - 1; row >= 0; row -= 1) {
        fillRow(table, row, subjects[row]?.day ?? 0, candidates);
    }
    return table;
}

function recordMatch<T extends MatchCandidate>(
    subject: IndexedSubject | undefined,
    candidate: IndexedCandidate<T> | undefined,
    results: (T | null)[]
): void {
    if (subject !== undefined && candidate !== undefined) {
        results[subject.index] = candidate.item;
    }
}

function assignMatches<T extends MatchCandidate>(
    table: MatchTable,
    subjects: readonly IndexedSubject[],
    candidates: readonly IndexedCandidate<T>[],
    results: (T | null)[]
): void {
    let row: number = 0;
    let col: number = 0;
    while (row < subjects.length && col < candidates.length) {
        const action: number = table.choice[row * table.width + col] ?? SKIP_SUBJECT;
        if (action === MATCH_PAIR) {
            recordMatch(subjects[row], candidates[col], results);
            row += 1;
            col += 1;
            continue;
        }
        row += action === SKIP_SUBJECT ? 1 : 0;
        col += action === SKIP_CANDIDATE ? 1 : 0;
    }
}

function groupByAmount<T extends { readonly amountMinor: number }, V>(
    items: readonly T[],
    toValue: (item: T, index: number) => V
): Map<number, V[]> {
    const groups: Map<number, V[]> = new Map<number, V[]>();
    for (let index: number = 0; index < items.length; index += 1) {
        const item: T | undefined = items[index];
        if (item === undefined) {
            continue;
        }
        const list: V[] = groups.get(item.amountMinor) ?? [];
        list.push(toValue(item, index));
        groups.set(item.amountMinor, list);
    }
    return groups;
}

export function matchCrossSource<T extends MatchCandidate>(subjects: readonly MatchSubject[], candidates: readonly T[]): (T | null)[] {
    const results: (T | null)[] = new Array<T | null>(subjects.length).fill(null);
    const subjectsByAmount: Map<number, IndexedSubject[]> = groupByAmount(
        subjects,
        (subject: MatchSubject, index: number): IndexedSubject => ({ index, day: dayNumber(subject.date) })
    );
    const candidatesByAmount: Map<number, IndexedCandidate<T>[]> = groupByAmount(
        candidates,
        (item: T): IndexedCandidate<T> => ({ item, day: dayNumber(item.date) })
    );
    for (const [amount, subjectGroup] of subjectsByAmount) {
        const candidateGroup: IndexedCandidate<T>[] = candidatesByAmount.get(amount) ?? [];
        if (candidateGroup.length === 0) {
            continue;
        }
        subjectGroup.sort(compareSubjects);
        candidateGroup.sort(compareCandidates);
        assignMatches(buildTable(subjectGroup, candidateGroup), subjectGroup, candidateGroup, results);
    }
    return results;
}
