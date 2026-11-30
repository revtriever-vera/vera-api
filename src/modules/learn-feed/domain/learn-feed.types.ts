export const LEARN_FEED_FILTERS = ['all', 'assets', 'study'] as const;
export type LearnFeedFilter = (typeof LEARN_FEED_FILTERS)[number];

export const LEARN_FEED_DEFAULT_LIMIT: number = 20;
export const LEARN_FEED_MAX_LIMIT: number = 50;
export const LEARN_FEED_DATED_PER_MATERIAL: number = 4;
export const LEARN_FEED_CURSOR_VERSION: number = 1;

export interface FeedPosition {
    readonly date: string;
    readonly id: string;
}

export interface FeedCursor {
    readonly version: number;
    readonly last: FeedPosition | null;
    readonly datedDone: boolean;
    readonly datedOut: number;
    readonly materialsOut: number;
    readonly suggested: readonly string[];
}

export type DatedFeedItem = FeedPosition;

export interface MaterialFeedItem {
    readonly id: string;
}

export interface SuggestedMaterial<M extends MaterialFeedItem, S> {
    readonly material: M;
    readonly suggestion: S;
}

export type FeedEntry<D extends DatedFeedItem, M extends MaterialFeedItem, S> =
    { readonly type: 'dated'; readonly item: D } | { readonly type: 'material'; readonly item: M; readonly suggestion: S | null };

export interface FeedPageInput<D extends DatedFeedItem, M extends MaterialFeedItem, S> {
    readonly dated: readonly D[];
    readonly materials: readonly M[];
    readonly suggestions: readonly SuggestedMaterial<M, S>[];
    readonly filter: LearnFeedFilter;
    readonly cursor: FeedCursor | null;
    readonly limit: number;
}

export interface FeedPage<D extends DatedFeedItem, M extends MaterialFeedItem, S> {
    readonly entries: FeedEntry<D, M, S>[];
    readonly next: FeedCursor | null;
}
