import { Injectable } from '@nestjs/common';
import { AccountModules, AccountModulesService } from '../../identity/services/account-modules.service';
import { HOLDER_FILTER_KINDS } from '../../../shared/holder/holder-filter';
import { HeldDocumentItem, HeldDocumentsFeedService } from '../../portfolio-watch/services/held-documents-feed.service';
import { MonthlyReviewPostsService, ReviewPostItem, ReviewPostsQuery } from '../../portfolio-watch/services/monthly-review-posts.service';
import { SustainCoverageHistoryService } from '../../self-sustain/services/sustain-coverage-history.service';
import { StudyFeedReading, StudyFeedService, StudyMaterialView, StudySuggestion } from '../../study/services/study-feed.service';
import { decodeFeedCursor, encodeFeedCursor } from '../domain/learn-feed-cursor';
import { assembleFeedPage } from '../domain/learn-feed-page';
import { LearnFeedPageQuery } from '../domain/learn-feed-query.types';
import { FeedCursor, FeedPage, SuggestedMaterial } from '../domain/learn-feed.types';
import { byNewest, DatedItem, documentOf, LearnFeedEntry, learnFeedItemOf, reviewOf } from '../services/learn-feed-items.mapper';
import { LearnFeedLogService } from '../services/learn-feed-log.service';
import { LearnFeedResponse } from '../validation/learn-feed.schemas';

type Page = FeedPage<DatedItem, StudyMaterialView, StudySuggestion>;

const NO_STUDY: StudyFeedReading = { suggestions: [], materials: [] };
const NO_COVERAGE: ReadonlyMap<string, number> = new Map();

function suggestedOf(reading: StudyFeedReading): SuggestedMaterial<StudyMaterialView, StudySuggestion>[] {
    return reading.suggestions.map((suggestion: StudySuggestion): SuggestedMaterial<StudyMaterialView, StudySuggestion> => ({
        material: suggestion.material,
        suggestion
    }));
}

@Injectable()
export class LearnFeedApplication {
    public constructor(
        private readonly documents: HeldDocumentsFeedService,
        private readonly reviews: MonthlyReviewPostsService,
        private readonly study: StudyFeedService,
        private readonly modules: AccountModulesService,
        private readonly coverage: SustainCoverageHistoryService,
        private readonly logs: LearnFeedLogService
    ) {}

    public async page(query: LearnFeedPageQuery): Promise<LearnFeedResponse> {
        const startedAt: number = performance.now();
        const cursor: FeedCursor | null = query.cursor === null ? null : decodeFeedCursor(query.cursor);
        const modules: AccountModules = await this.modules.current();
        const [dated, reading]: [DatedItem[], StudyFeedReading] = await Promise.all([
            this.datedOf(query, cursor, modules),
            query.filter === 'assets' ? Promise.resolve(NO_STUDY) : this.study.read(query.search)
        ]);
        const page: Page = assembleFeedPage({
            dated,
            materials: reading.materials,
            suggestions: suggestedOf(reading),
            filter: query.filter,
            cursor,
            limit: query.limit
        });
        this.logServed(query, cursor, page, dated, startedAt);
        return this.responseOf(page);
    }

    private responseOf(page: Page): LearnFeedResponse {
        return {
            notice: this.documents.notice(),
            items: page.entries.map((entry: LearnFeedEntry) => learnFeedItemOf(entry)),
            nextCursor: page.next === null ? null : encodeFeedCursor(page.next)
        };
    }

    private async datedOf(query: LearnFeedPageQuery, cursor: FeedCursor | null, modules: AccountModules): Promise<DatedItem[]> {
        if (!modules.portfolio || query.filter === 'study' || cursor?.datedDone === true) {
            return [];
        }
        const window: ReviewPostsQuery = { before: cursor?.last ?? null, search: query.search, limit: query.limit + 1 };
        const [documents, reviews]: [HeldDocumentItem[], ReviewPostItem[]] = await Promise.all([
            this.documents.read({ ...window, holder: query.holder }),
            query.holder.kind === HOLDER_FILTER_KINDS.any ? this.reviews.read(window) : Promise.resolve([])
        ]);
        const coverage: ReadonlyMap<string, number> = await this.coverageOf(reviews, modules);
        return [...documents.map(documentOf), ...reviews.map((review: ReviewPostItem): DatedItem => reviewOf(review, coverage))]
            .sort(byNewest)
            .slice(0, window.limit);
    }

    private async coverageOf(reviews: readonly ReviewPostItem[], modules: AccountModules): Promise<ReadonlyMap<string, number>> {
        if (!modules.spending || reviews.length === 0) {
            return NO_COVERAGE;
        }
        return this.coverage.ofMonths(reviews.map((review: ReviewPostItem): string => review.month));
    }

    private logServed(
        query: LearnFeedPageQuery,
        cursor: FeedCursor | null,
        page: Page,
        dated: readonly DatedItem[],
        startedAt: number
    ): void {
        this.logs.served({
            filter: query.filter,
            searched: query.search !== null,
            firstPage: cursor === null,
            items: page.entries.length,
            documents: dated.filter((item: DatedItem): boolean => item.type === 'document').length,
            reviews: dated.filter((item: DatedItem): boolean => item.type === 'review').length,
            hasMore: page.next !== null,
            durationMs: Math.round(performance.now() - startedAt)
        });
    }
}
