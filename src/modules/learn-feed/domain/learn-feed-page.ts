import {
    DatedFeedItem,
    FeedCursor,
    FeedEntry,
    FeedPage,
    FeedPageInput,
    FeedPosition,
    LEARN_FEED_CURSOR_VERSION,
    LEARN_FEED_DATED_PER_MATERIAL,
    MaterialFeedItem,
    SuggestedMaterial
} from './learn-feed.types';

interface Progress {
    last: FeedPosition | null;
    datedTaken: number;
    datedOut: number;
    materialsOut: number;
}

interface Sources<D extends DatedFeedItem, M extends MaterialFeedItem> {
    readonly dated: readonly D[];
    readonly materials: readonly M[];
    readonly datedDone: boolean;
}

function topSuggestions<D extends DatedFeedItem, M extends MaterialFeedItem, S>(input: FeedPageInput<D, M, S>): SuggestedMaterial<M, S>[] {
    if (input.cursor !== null || input.filter === 'assets') {
        return [];
    }
    return input.suggestions.slice(0, input.limit);
}

function sourcesOf<D extends DatedFeedItem, M extends MaterialFeedItem, S>(
    input: FeedPageInput<D, M, S>,
    suggested: ReadonlySet<string>
): Sources<D, M> {
    const datedDone: boolean = input.filter === 'study' || (input.cursor?.datedDone ?? false);
    return {
        dated: datedDone ? [] : input.dated,
        materials: input.filter === 'assets' ? [] : input.materials.filter((material: M): boolean => !suggested.has(material.id)),
        datedDone
    };
}

function datedLeft<D extends DatedFeedItem, M extends MaterialFeedItem>(sources: Sources<D, M>, progress: Progress): boolean {
    return progress.datedTaken < sources.dated.length;
}

function materialsLeft<D extends DatedFeedItem, M extends MaterialFeedItem>(sources: Sources<D, M>, progress: Progress): boolean {
    return progress.materialsOut < sources.materials.length;
}

function materialIsDue<D extends DatedFeedItem, M extends MaterialFeedItem>(sources: Sources<D, M>, progress: Progress): boolean {
    if (!materialsLeft(sources, progress)) {
        return false;
    }
    return !datedLeft(sources, progress) || progress.datedOut >= LEARN_FEED_DATED_PER_MATERIAL * (progress.materialsOut + 1);
}

function nextEntry<D extends DatedFeedItem, M extends MaterialFeedItem, S>(
    sources: Sources<D, M>,
    progress: Progress
): FeedEntry<D, M, S> | null {
    if (materialIsDue(sources, progress)) {
        const material: M | undefined = sources.materials[progress.materialsOut];
        progress.materialsOut += 1;
        return material === undefined ? null : { type: 'material', item: material, suggestion: null };
    }
    const dated: D | undefined = sources.dated[progress.datedTaken];
    if (dated === undefined) {
        return null;
    }
    progress.datedTaken += 1;
    progress.datedOut += 1;
    progress.last = { date: dated.date, id: dated.id };
    return { type: 'dated', item: dated };
}

function nextCursorOf<D extends DatedFeedItem, M extends MaterialFeedItem>(
    sources: Sources<D, M>,
    progress: Progress,
    suggested: readonly string[]
): FeedCursor | null {
    const datedDone: boolean = sources.datedDone || !datedLeft(sources, progress);
    if (datedDone && !materialsLeft(sources, progress)) {
        return null;
    }
    return {
        version: LEARN_FEED_CURSOR_VERSION,
        last: progress.last,
        datedDone,
        datedOut: progress.datedOut,
        materialsOut: progress.materialsOut,
        suggested: [...suggested]
    };
}

function startOf(cursor: FeedCursor | null): Progress {
    return {
        last: cursor?.last ?? null,
        datedTaken: 0,
        datedOut: cursor?.datedOut ?? 0,
        materialsOut: cursor?.materialsOut ?? 0
    };
}

function fill<D extends DatedFeedItem, M extends MaterialFeedItem, S>(
    entries: FeedEntry<D, M, S>[],
    sources: Sources<D, M>,
    progress: Progress,
    limit: number
): void {
    let entry: FeedEntry<D, M, S> | null = entries.length < limit ? nextEntry<D, M, S>(sources, progress) : null;
    while (entry !== null) {
        entries.push(entry);
        entry = entries.length < limit ? nextEntry<D, M, S>(sources, progress) : null;
    }
}

export function assembleFeedPage<D extends DatedFeedItem, M extends MaterialFeedItem, S>(input: FeedPageInput<D, M, S>): FeedPage<D, M, S> {
    const top: SuggestedMaterial<M, S>[] = topSuggestions(input);
    const suggested: string[] = [
        ...(input.cursor?.suggested ?? []),
        ...top.map((entry: SuggestedMaterial<M, S>): string => entry.material.id)
    ];
    const sources: Sources<D, M> = sourcesOf(input, new Set<string>(suggested));
    const progress: Progress = startOf(input.cursor);
    const entries: FeedEntry<D, M, S>[] = top.map((entry: SuggestedMaterial<M, S>): FeedEntry<D, M, S> => ({
        type: 'material',
        item: entry.material,
        suggestion: entry.suggestion
    }));
    fill(entries, sources, progress, input.limit);
    return { entries, next: nextCursorOf(sources, progress, suggested) };
}
