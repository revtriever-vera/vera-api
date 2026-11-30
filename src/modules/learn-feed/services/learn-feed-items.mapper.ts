import type { HeldDocumentItem } from '../../portfolio-watch/services/held-documents-feed.service';
import type { ReviewPostItem } from '../../portfolio-watch/services/monthly-review-posts.service';
import type { StudyMaterialView, StudySuggestion } from '../../study/services/study-feed.service';
import { LearnFeedDated } from '../domain/learn-feed-query.types';
import { FeedEntry } from '../domain/learn-feed.types';
import { LearnFeedItem, LearnFeedStudy } from '../validation/learn-feed.schemas';

export type DatedItem = LearnFeedDated<HeldDocumentItem, ReviewPostItem>;
export type LearnFeedEntry = FeedEntry<DatedItem, StudyMaterialView, StudySuggestion>;

export function documentOf(document: HeldDocumentItem): DatedItem {
    return { type: 'document', ...document };
}

export function reviewOf(review: ReviewPostItem): DatedItem {
    return { type: 'review', ...review, topMover: review.topMover === null ? null : { ...review.topMover } };
}

export function byNewest(left: DatedItem, right: DatedItem): number {
    return right.date.localeCompare(left.date) || right.id.localeCompare(left.id);
}

function studyItemOf(material: StudyMaterialView, suggestion: StudySuggestion | null): LearnFeedStudy {
    return {
        type: 'study',
        ...material,
        triggers: [...material.triggers],
        classKeys: [...material.classKeys],
        suggestion: suggestion === null ? null : { trigger: suggestion.trigger, classKey: suggestion.classKey, reason: suggestion.reason }
    };
}

export function learnFeedItemOf(entry: LearnFeedEntry): LearnFeedItem {
    return entry.type === 'dated' ? entry.item : studyItemOf(entry.item, entry.suggestion);
}
