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

interface FlowEdge {
    readonly to: number;
    readonly rev: number;
    readonly cost: number;
    cap: number;
}

interface ComponentGraph<T extends MatchCandidate> {
    readonly days: readonly number[];
    readonly subjectGroups: readonly (readonly number[])[];
    readonly candidateGroups: readonly (readonly T[])[];
    readonly sourceNode: number;
    readonly adjacency: FlowEdge[][];
    readonly potentials: number[];
    readonly demand: number[];
    readonly used: number[];
}

interface ShortestPaths {
    readonly dist: number[];
    readonly prevNode: number[];
    readonly prevEdge: number[];
    readonly maxDist: number;
}

interface HeapEntry {
    readonly node: number;
    readonly dist: number;
}

interface BestDay<T extends MatchCandidate> {
    readonly dayIndex: number;
    readonly cost: number;
    readonly candidate: T;
}

interface FlowSlot {
    readonly dayIndex: number;
    readonly distance: number;
    remaining: number;
}

function compareCandidates(left: MatchCandidate, right: MatchCandidate): number {
    const byAge: number = left.createdAt.getTime() - right.createdAt.getTime();
    if (byAge !== 0) {
        return byAge;
    }
    if (left.id === right.id) {
        return 0;
    }
    return left.id < right.id ? -1 : 1;
}

function addEdge(adjacency: FlowEdge[][], from: number, to: number, cap: number, cost: number): FlowEdge {
    const forwardList: FlowEdge[] = adjacency[from] ?? [];
    const backwardList: FlowEdge[] = adjacency[to] ?? [];
    const forward: FlowEdge = { to, rev: backwardList.length, cost, cap };
    const backward: FlowEdge = { to: from, rev: forwardList.length, cost: -cost, cap: 0 };
    forwardList.push(forward);
    backwardList.push(backward);
    return forward;
}

function pushHeap(heap: HeapEntry[], entry: HeapEntry): void {
    heap.push(entry);
    let index: number = heap.length - 1;
    while (index > 0) {
        const parent: number = Math.floor((index - 1) / 2);
        const parentEntry: HeapEntry | undefined = heap[parent];
        if (parentEntry === undefined || parentEntry.dist <= entry.dist) {
            return;
        }
        heap[index] = parentEntry;
        heap[parent] = entry;
        index = parent;
    }
}

function smallestChild(heap: readonly HeapEntry[], index: number): number {
    const left: number = index * 2 + 1;
    const right: number = left + 1;
    const leftEntry: HeapEntry | undefined = heap[left];
    const rightEntry: HeapEntry | undefined = heap[right];
    if (rightEntry !== undefined && leftEntry !== undefined && rightEntry.dist < leftEntry.dist) {
        return right;
    }
    return left;
}

function popHeap(heap: HeapEntry[]): HeapEntry | undefined {
    const top: HeapEntry | undefined = heap[0];
    const last: HeapEntry | undefined = heap.pop();
    if (heap.length === 0 || last === undefined) {
        return top;
    }
    heap[0] = last;
    let index: number = 0;
    while (index * 2 + 1 < heap.length) {
        const child: number = smallestChild(heap, index);
        const childEntry: HeapEntry | undefined = heap[child];
        if (childEntry === undefined || last.dist <= childEntry.dist) {
            return top;
        }
        heap[index] = childEntry;
        heap[child] = last;
        index = child;
    }
    return top;
}

function relaxEdge<T extends MatchCandidate>(
    graph: ComponentGraph<T>,
    paths: ShortestPaths,
    heap: HeapEntry[],
    current: HeapEntry,
    edgeIndex: number
): void {
    const edge: FlowEdge | undefined = graph.adjacency[current.node]?.[edgeIndex];
    if (edge === undefined || edge.cap <= 0) {
        return;
    }
    const nextDist: number = current.dist + edge.cost + (graph.potentials[current.node] ?? 0) - (graph.potentials[edge.to] ?? 0);
    if (nextDist >= (paths.dist[edge.to] ?? Number.POSITIVE_INFINITY)) {
        return;
    }
    paths.dist[edge.to] = nextDist;
    paths.prevNode[edge.to] = current.node;
    paths.prevEdge[edge.to] = edgeIndex;
    pushHeap(heap, { node: edge.to, dist: nextDist });
}

function relaxNode<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths, heap: HeapEntry[], current: HeapEntry): void {
    const edges: readonly FlowEdge[] = graph.adjacency[current.node] ?? [];
    for (let edgeIndex: number = 0; edgeIndex < edges.length; edgeIndex += 1) {
        relaxEdge(graph, paths, heap, current, edgeIndex);
    }
}

function shortestPaths<T extends MatchCandidate>(graph: ComponentGraph<T>): ShortestPaths {
    const nodeCount: number = graph.adjacency.length;
    const paths: ShortestPaths = {
        dist: new Array<number>(nodeCount).fill(Number.POSITIVE_INFINITY),
        prevNode: new Array<number>(nodeCount).fill(-1),
        prevEdge: new Array<number>(nodeCount).fill(-1),
        maxDist: 0
    };
    const heap: HeapEntry[] = [{ node: graph.sourceNode, dist: 0 }];
    paths.dist[graph.sourceNode] = 0;
    let maxDist: number = 0;
    while (heap.length > 0) {
        const current: HeapEntry | undefined = popHeap(heap);
        if (current === undefined || current.dist !== paths.dist[current.node]) {
            continue;
        }
        maxDist = Math.max(maxDist, current.dist);
        relaxNode(graph, paths, heap, current);
    }
    return { ...paths, maxDist };
}

function nextUnused<T extends MatchCandidate>(graph: ComponentGraph<T>, dayIndex: number): T | undefined {
    if ((graph.demand[dayIndex] ?? 0) <= 0) {
        return undefined;
    }
    return graph.candidateGroups[dayIndex]?.[graph.used[dayIndex] ?? 0];
}

function trueCostOf<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths, dayIndex: number): number {
    const rightNode: number = graph.days.length + dayIndex;
    const distance: number = paths.dist[rightNode] ?? Number.POSITIVE_INFINITY;
    return Number.isFinite(distance) ? distance + (graph.potentials[rightNode] ?? 0) : Number.POSITIVE_INFINITY;
}

function isBetterTarget<T extends MatchCandidate>(cost: number, candidate: T, best: BestDay<T> | null): boolean {
    if (best === null) {
        return true;
    }
    return cost !== best.cost ? cost < best.cost : compareCandidates(candidate, best.candidate) < 0;
}

function bestTargetDay<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths): BestDay<T> | null {
    let best: BestDay<T> | null = null;
    for (let dayIndex: number = 0; dayIndex < graph.days.length; dayIndex += 1) {
        const candidate: T | undefined = nextUnused(graph, dayIndex);
        const cost: number = trueCostOf(graph, paths, dayIndex);
        if (candidate !== undefined && Number.isFinite(cost) && isBetterTarget(cost, candidate, best)) {
            best = { dayIndex, cost, candidate };
        }
    }
    return best;
}

function bestRivalCandidate<T extends MatchCandidate>(
    graph: ComponentGraph<T>,
    paths: ShortestPaths,
    bestDay: number,
    bestCost: number
): T | null {
    let rival: T | null = null;
    for (let dayIndex: number = 0; dayIndex < graph.days.length; dayIndex += 1) {
        const candidate: T | undefined = dayIndex === bestDay ? undefined : nextUnused(graph, dayIndex);
        if (candidate === undefined || trueCostOf(graph, paths, dayIndex) !== bestCost) {
            continue;
        }
        if (rival === null || compareCandidates(candidate, rival) < 0) {
            rival = candidate;
        }
    }
    return rival;
}

function pathBottleneck<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths, targetDay: number): number {
    let bottleneck: number = graph.demand[targetDay] ?? 0;
    let node: number = graph.days.length + targetDay;
    while (node !== graph.sourceNode) {
        const prev: number = paths.prevNode[node] ?? -1;
        const edgeIndex: number = paths.prevEdge[node] ?? -1;
        const edge: FlowEdge | undefined = graph.adjacency[prev]?.[edgeIndex];
        bottleneck = Math.min(bottleneck, edge?.cap ?? 0);
        node = prev;
    }
    return bottleneck;
}

function pushLimit<T extends MatchCandidate>(graph: ComponentGraph<T>, targetDay: number, rival: T | null, bottleneck: number): number {
    if (rival === null) {
        return bottleneck;
    }
    const group: readonly T[] = graph.candidateGroups[targetDay] ?? [];
    const start: number = graph.used[targetDay] ?? 0;
    let count: number = 1;
    while (count < bottleneck) {
        const candidate: T | undefined = group[start + count];
        if (candidate === undefined || compareCandidates(candidate, rival) > 0) {
            return count;
        }
        count += 1;
    }
    return count;
}

function augmentFlow<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths, targetDay: number, amount: number): void {
    let node: number = graph.days.length + targetDay;
    while (node !== graph.sourceNode) {
        const prev: number = paths.prevNode[node] ?? -1;
        const edgeIndex: number = paths.prevEdge[node] ?? -1;
        const forward: FlowEdge | undefined = graph.adjacency[prev]?.[edgeIndex];
        const backward: FlowEdge | undefined = forward === undefined ? undefined : graph.adjacency[node]?.[forward.rev];
        if (forward !== undefined && backward !== undefined) {
            forward.cap -= amount;
            backward.cap += amount;
        }
        node = prev;
    }
    graph.demand[targetDay] = (graph.demand[targetDay] ?? 0) - amount;
    graph.used[targetDay] = (graph.used[targetDay] ?? 0) + amount;
}

function updatePotentials<T extends MatchCandidate>(graph: ComponentGraph<T>, paths: ShortestPaths): void {
    for (let node: number = 0; node < graph.potentials.length; node += 1) {
        const distance: number = paths.dist[node] ?? Number.POSITIVE_INFINITY;
        const delta: number = Number.isFinite(distance) ? distance : paths.maxDist;
        graph.potentials[node] = (graph.potentials[node] ?? 0) + delta;
    }
}

function initDayNode<T extends MatchCandidate>(graph: ComponentGraph<T>, leftIndex: number): number {
    const supply: number = graph.subjectGroups[leftIndex]?.length ?? 0;
    const capacity: number = graph.candidateGroups[leftIndex]?.length ?? 0;
    const initial: number = Math.min(supply, capacity);
    graph.used[leftIndex] = initial;
    graph.demand[leftIndex] = capacity - initial;
    if (supply > initial) {
        addEdge(graph.adjacency, graph.sourceNode, leftIndex, supply - initial, 0);
    }
    return initial;
}

function addDayCrossEdges<T extends MatchCandidate>(graph: ComponentGraph<T>, leftIndex: number, initial: number): void {
    const width: number = graph.days.length;
    const leftDay: number = graph.days[leftIndex] ?? 0;
    const start: number = Math.max(0, leftIndex - MAX_CROSS_SOURCE_DAYS);
    const end: number = Math.min(width - 1, leftIndex + MAX_CROSS_SOURCE_DAYS);
    for (let rightIndex: number = start; rightIndex <= end; rightIndex += 1) {
        const distance: number = Math.abs(leftDay - (graph.days[rightIndex] ?? leftDay));
        if (distance > MAX_CROSS_SOURCE_DAYS) {
            continue;
        }
        const forward: FlowEdge = addEdge(graph.adjacency, leftIndex, width + rightIndex, Number.POSITIVE_INFINITY, distance);
        const backward: FlowEdge | undefined = graph.adjacency[width + rightIndex]?.[forward.rev];
        if (rightIndex === leftIndex && backward !== undefined) {
            backward.cap = initial;
        }
    }
}

function buildComponentGraph<T extends MatchCandidate>(
    days: readonly number[],
    subjectDays: ReadonlyMap<number, readonly number[]>,
    candidateDays: ReadonlyMap<number, readonly T[]>
): ComponentGraph<T> {
    const width: number = days.length;
    const sourceNode: number = width * 2;
    const graph: ComponentGraph<T> = {
        days,
        subjectGroups: days.map((day: number): readonly number[] => subjectDays.get(day) ?? []),
        candidateGroups: days.map((day: number): readonly T[] => candidateDays.get(day) ?? []),
        sourceNode,
        adjacency: Array.from({ length: sourceNode + 1 }, (): FlowEdge[] => []),
        potentials: new Array<number>(sourceNode + 1).fill(0),
        demand: new Array<number>(width).fill(0),
        used: new Array<number>(width).fill(0)
    };
    for (let leftIndex: number = 0; leftIndex < width; leftIndex += 1) {
        addDayCrossEdges(graph, leftIndex, initDayNode(graph, leftIndex));
    }
    return graph;
}

function solveComponent<T extends MatchCandidate>(graph: ComponentGraph<T>): void {
    const sourceEdges: readonly FlowEdge[] = graph.adjacency[graph.sourceNode] ?? [];
    if (sourceEdges.length === 0) {
        return;
    }
    let active: boolean = true;
    while (active) {
        const paths: ShortestPaths = shortestPaths(graph);
        const best: BestDay<T> | null = bestTargetDay(graph, paths);
        if (best === null) {
            active = false;
            continue;
        }
        const rival: T | null = bestRivalCandidate(graph, paths, best.dayIndex, best.cost);
        const bottleneck: number = pathBottleneck(graph, paths, best.dayIndex);
        augmentFlow(graph, paths, best.dayIndex, pushLimit(graph, best.dayIndex, rival, bottleneck));
        updatePotentials(graph, paths);
    }
}

function outgoingFlowSlots<T extends MatchCandidate>(graph: ComponentGraph<T>, leftIndex: number): FlowSlot[] {
    const width: number = graph.days.length;
    const edges: readonly FlowEdge[] = graph.adjacency[leftIndex] ?? [];
    const slots: FlowSlot[] = [];
    for (const edge of edges) {
        if (edge.to < width || edge.to >= graph.sourceNode) {
            continue;
        }
        const flow: number = graph.adjacency[edge.to]?.[edge.rev]?.cap ?? 0;
        if (flow > 0) {
            slots.push({ dayIndex: edge.to - width, distance: edge.cost, remaining: flow });
        }
    }
    return slots;
}

function slotCandidate<T extends MatchCandidate>(graph: ComponentGraph<T>, slot: FlowSlot, cursors: readonly number[]): T | undefined {
    if (slot.remaining <= 0) {
        return undefined;
    }
    return graph.candidateGroups[slot.dayIndex]?.[cursors[slot.dayIndex] ?? 0];
}

function isBetterSlot<T extends MatchCandidate>(
    candidateSlot: FlowSlot,
    candidate: T,
    bestSlot: FlowSlot | null,
    bestCandidate: T | null
): boolean {
    if (bestSlot === null || bestCandidate === null) {
        return true;
    }
    return candidateSlot.distance !== bestSlot.distance
        ? candidateSlot.distance < bestSlot.distance
        : compareCandidates(candidate, bestCandidate) < 0;
}

function pickFlowSlot<T extends MatchCandidate>(
    graph: ComponentGraph<T>,
    slots: readonly FlowSlot[],
    cursors: readonly number[]
): FlowSlot | null {
    let bestSlot: FlowSlot | null = null;
    let bestCandidate: T | null = null;
    for (const slot of slots) {
        const candidate: T | undefined = slotCandidate(graph, slot, cursors);
        if (candidate !== undefined && isBetterSlot(slot, candidate, bestSlot, bestCandidate)) {
            bestSlot = slot;
            bestCandidate = candidate;
        }
    }
    return bestSlot;
}

function assignDaySubjects<T extends MatchCandidate>(
    graph: ComponentGraph<T>,
    leftIndex: number,
    cursors: number[],
    results: (T | null)[],
    matchedIds: Set<string>
): void {
    const slots: FlowSlot[] = outgoingFlowSlots(graph, leftIndex);
    const subjects: readonly number[] = graph.subjectGroups[leftIndex] ?? [];
    for (const subjectIndex of subjects) {
        const slot: FlowSlot | null = pickFlowSlot(graph, slots, cursors);
        if (slot === null) {
            return;
        }
        const cursor: number = cursors[slot.dayIndex] ?? 0;
        const chosen: T | undefined = graph.candidateGroups[slot.dayIndex]?.[cursor];
        if (chosen !== undefined) {
            results[subjectIndex] = chosen;
            matchedIds.add(chosen.id);
            cursors[slot.dayIndex] = cursor + 1;
            slot.remaining -= 1;
        }
    }
}

function assignComponentMatches<T extends MatchCandidate>(graph: ComponentGraph<T>, results: (T | null)[], matchedIds: Set<string>): void {
    const cursors: number[] = new Array<number>(graph.days.length).fill(0);
    for (let leftIndex: number = 0; leftIndex < graph.days.length; leftIndex += 1) {
        assignDaySubjects(graph, leftIndex, cursors, results, matchedIds);
    }
}

function groupSubjectsByDay(subjects: readonly IndexedSubject[]): Map<number, number[]> {
    const byDay: Map<number, number[]> = new Map<number, number[]>();
    for (const subject of subjects) {
        const list: number[] = byDay.get(subject.day) ?? [];
        list.push(subject.index);
        byDay.set(subject.day, list);
    }
    return byDay;
}

function groupCandidatesByDay<T extends MatchCandidate>(candidates: readonly T[]): Map<number, T[]> {
    const byDay: Map<number, T[]> = new Map<number, T[]>();
    for (const candidate of candidates) {
        const day: number = dayNumber(candidate.date);
        const list: T[] = byDay.get(day) ?? [];
        list.push(candidate);
        byDay.set(day, list);
    }
    for (const list of byDay.values()) {
        list.sort(compareCandidates);
    }
    return byDay;
}

function splitDayComponents(
    subjectDays: ReadonlyMap<number, readonly number[]>,
    candidateDays: ReadonlyMap<number, readonly MatchCandidate[]>
): number[][] {
    const unique: Set<number> = new Set<number>([...subjectDays.keys(), ...candidateDays.keys()]);
    const sorted: number[] = [...unique].sort((left: number, right: number): number => left - right);
    const components: number[][] = [];
    for (const day of sorted) {
        const current: number[] | undefined = components.at(-1);
        const last: number | undefined = current?.at(-1);
        if (current !== undefined && last !== undefined && day - last <= MAX_CROSS_SOURCE_DAYS) {
            current.push(day);
            continue;
        }
        components.push([day]);
    }
    return components;
}

function pruneMatched<T extends MatchCandidate>(candidates: readonly T[], matchedIds: ReadonlySet<string>): T[] {
    const remaining: T[] = [];
    for (const candidate of candidates) {
        if (!matchedIds.has(candidate.id)) {
            remaining.push(candidate);
        }
    }
    return remaining;
}

function matchSameAmount<T extends MatchCandidate>(
    subjects: readonly IndexedSubject[],
    candidates: readonly T[],
    results: (T | null)[]
): T[] {
    const subjectDays: Map<number, number[]> = groupSubjectsByDay(subjects);
    const candidateDays: Map<number, T[]> = groupCandidatesByDay(candidates);
    const matchedIds: Set<string> = new Set<string>();
    for (const componentDays of splitDayComponents(subjectDays, candidateDays)) {
        const graph: ComponentGraph<T> = buildComponentGraph(componentDays, subjectDays, candidateDays);
        solveComponent(graph);
        assignComponentMatches(graph, results, matchedIds);
    }
    return pruneMatched(candidates, matchedIds);
}

function groupSubjectsByAmount(subjects: readonly MatchSubject[]): Map<number, IndexedSubject[]> {
    const byAmount: Map<number, IndexedSubject[]> = new Map<number, IndexedSubject[]>();
    for (let index: number = 0; index < subjects.length; index += 1) {
        const subject: MatchSubject | undefined = subjects[index];
        if (subject === undefined) {
            continue;
        }
        const list: IndexedSubject[] = byAmount.get(subject.amountMinor) ?? [];
        list.push({ index, day: dayNumber(subject.date) });
        byAmount.set(subject.amountMinor, list);
    }
    return byAmount;
}

export class CandidatePool<T extends MatchCandidate = MatchCandidate> {
    private readonly byAmount: Map<number, T[]> = new Map<number, T[]>();

    public constructor(candidates: readonly T[]) {
        for (const candidate of candidates) {
            const sameAmount: T[] = this.byAmount.get(candidate.amountMinor) ?? [];
            sameAmount.push(candidate);
            this.byAmount.set(candidate.amountMinor, sameAmount);
        }
    }

    public take(subject: MatchSubject): T | null {
        return this.matchAll([subject])[0] ?? null;
    }

    public matchAll(subjects: readonly MatchSubject[]): (T | null)[] {
        const results: (T | null)[] = new Array<T | null>(subjects.length).fill(null);
        for (const [amount, group] of groupSubjectsByAmount(subjects)) {
            const candidates: T[] | undefined = this.byAmount.get(amount);
            if (candidates !== undefined && candidates.length > 0) {
                this.byAmount.set(amount, matchSameAmount(group, candidates, results));
            }
        }
        return results;
    }
}
