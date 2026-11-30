import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { MonthlyReviewDomain } from '../domain/monthly-review.domain';
import { MonthlyReviewRow } from '../domain/monthly-review.types';
import { reviewPostOf, reviewPostsPage, StoredReview } from '../domain/learn-feed-reviews';
import { ReviewPostItem, ReviewPostsQuery } from '../domain/learn-feed-reviews.types';
import { MonthlyReview, monthlyReviewSchema } from '../validation/monthly-review.schemas';

export type { ReviewPostItem, ReviewPostsQuery };

function storedOf(row: MonthlyReviewRow): StoredReview[] {
    const parsed: { success: true; data: MonthlyReview } | { success: false } = monthlyReviewSchema.safeParse(row.payload);
    return parsed.success ? [{ id: row.id, createdAt: row.createdAt, review: parsed.data }] : [];
}

@Injectable()
export class MonthlyReviewPostsService {
    public constructor(
        private readonly reviews: MonthlyReviewDomain,
        private readonly context: AppContext
    ) {}

    public async read(query: ReviewPostsQuery): Promise<ReviewPostItem[]> {
        if (query.limit <= 0) {
            return [];
        }
        const rows: MonthlyReviewRow[] = await this.reviews.listRecent();
        const posts: ReviewPostItem[] = rows.flatMap(storedOf).map(reviewPostOf);
        return reviewPostsPage(posts, query, this.context.get().locale);
    }
}
