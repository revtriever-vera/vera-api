export interface ReviewPostItem {
    readonly id: string;
    readonly month: string;
    readonly date: string;
    readonly baseCurrency: string;
    readonly returnPct: number | null;
    readonly topMover: { readonly symbol: string; readonly variationPct: number } | null;
    readonly incomeMinor: number;
}

export interface ReviewPostsQuery {
    readonly before: { readonly date: string; readonly id: string } | null;
    readonly search: string | null;
    readonly limit: number;
}
