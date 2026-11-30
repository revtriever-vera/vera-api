import { Injectable } from '@nestjs/common';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { HeldDocumentItem, HeldDocumentsFeedService } from '../../portfolio-watch/services/held-documents-feed.service';
import { StudyFeedReading, StudyFeedService, StudyMaterialView, StudySuggestion } from '../../study/services/study-feed.service';
import { decodeFeedCursor, encodeFeedCursor } from '../domain/learn-feed-cursor';
import { assembleFeedPage } from '../domain/learn-feed-page';
import { LearnFeedPageQuery } from '../domain/learn-feed-query.types';
import { FeedCursor, FeedPage, SuggestedMaterial } from '../domain/learn-feed.types';
import { LearnFeedEntry, learnFeedItemOf } from '../services/learn-feed-items.mapper';
import { LearnFeedLogService } from '../services/learn-feed-log.service';
import { LearnFeedResponse } from '../validation/learn-feed.schemas';

type Page = FeedPage<HeldDocumentItem, StudyMaterialView, StudySuggestion>;

const NO_STUDY: StudyFeedReading = { suggestions: [], materials: [] };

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
        private readonly study: StudyFeedService,
        private readonly modules: AccountModulesService,
        private readonly logs: LearnFeedLogService
    ) {}

    public async page(query: LearnFeedPageQuery): Promise<LearnFeedResponse> {
        const startedAt: number = performance.now();
        const cursor: FeedCursor | null = query.cursor === null ? null : decodeFeedCursor(query.cursor);
        const investments: boolean = (await this.modules.current()).portfolio;
        const [dated, reading]: [HeldDocumentItem[], StudyFeedReading] = await Promise.all([
            this.datedOf(query, cursor, investments),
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
        this.logServed(query, cursor, page, dated.length, startedAt);
        return this.responseOf(page);
    }

    private responseOf(page: Page): LearnFeedResponse {
        return {
            notice: this.documents.notice(),
            items: page.entries.map((entry: LearnFeedEntry) => learnFeedItemOf(entry)),
            nextCursor: page.next === null ? null : encodeFeedCursor(page.next)
        };
    }

    private async datedOf(query: LearnFeedPageQuery, cursor: FeedCursor | null, investments: boolean): Promise<HeldDocumentItem[]> {
        if (!investments || query.filter === 'study' || cursor?.datedDone === true) {
            return [];
        }
        return this.documents.read({ holder: query.holder, before: cursor?.last ?? null, search: query.search, limit: query.limit + 1 });
    }

    private logServed(query: LearnFeedPageQuery, cursor: FeedCursor | null, page: Page, documents: number, startedAt: number): void {
        this.logs.served({
            filter: query.filter,
            searched: query.search !== null,
            firstPage: cursor === null,
            items: page.entries.length,
            documents,
            hasMore: page.next !== null,
            durationMs: Math.round(performance.now() - startedAt)
        });
    }
}
