import { AppLocale } from '../../../shared/i18n/locale';
import type { MonthlyReview } from '../validation/monthly-review.schemas';
import { foldedText } from './learn-feed-documents';
import { ReviewPostItem, ReviewPostsQuery } from './learn-feed-reviews.types';

type PriceMove = MonthlyReview['topGainers'][number];

const SEARCH_WORDS: Readonly<Record<AppLocale, string>> = {
    'pt-BR': 'raio-x raio x do mes resumo do mes como foi meu mes',
    en: 'raio-x monthly review month in review summary of the month how was my month'
};

export interface StoredReview {
    readonly id: string;
    readonly createdAt: Date;
    readonly review: MonthlyReview;
}

function topMoverOf(review: MonthlyReview): ReviewPostItem['topMover'] {
    let chosen: PriceMove | null = null;
    for (const move of [...review.topGainers, ...review.topLosers]) {
        if (chosen === null || Math.abs(move.variationPct) > Math.abs(chosen.variationPct)) {
            chosen = move;
        }
    }
    return chosen === null ? null : { symbol: chosen.symbol, variationPct: chosen.variationPct };
}

export function reviewPostOf(stored: StoredReview): ReviewPostItem {
    return {
        id: stored.id,
        month: stored.review.month,
        date: stored.createdAt.toISOString(),
        baseCurrency: stored.review.baseCurrency,
        returnPct: stored.review.returnPct ?? null,
        topMover: topMoverOf(stored.review),
        incomeMinor: stored.review.income.amountMinor
    };
}

function monthWordsOf(month: string, locale: AppLocale): string {
    const [year, number] = month.split('-');
    const name: string = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
        new Date(Date.UTC(Number(year), Number(number) - 1, 1))
    );
    return `${name} ${year ?? ''} ${month}`;
}

export function reviewMatches(post: ReviewPostItem, search: string, locale: AppLocale): boolean {
    return foldedText(`${SEARCH_WORDS[locale]} ${monthWordsOf(post.month, locale)}`).includes(foldedText(search));
}

function isBefore(post: ReviewPostItem, before: ReviewPostsQuery['before']): boolean {
    return before === null || post.date < before.date || (post.date === before.date && post.id < before.id);
}

export function reviewPostsPage(posts: readonly ReviewPostItem[], query: ReviewPostsQuery, locale: AppLocale): ReviewPostItem[] {
    const search: string | null = query.search;
    return posts
        .filter((post: ReviewPostItem): boolean => isBefore(post, query.before))
        .filter((post: ReviewPostItem): boolean => search === null || reviewMatches(post, search, locale))
        .sort(
            (left: ReviewPostItem, right: ReviewPostItem): number => right.date.localeCompare(left.date) || right.id.localeCompare(left.id)
        )
        .slice(0, Math.max(0, query.limit));
}
