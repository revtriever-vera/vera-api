import type { HeldDocumentItem } from '../../portfolio-watch/services/held-documents-feed.service';
import type { StudyMaterialView, StudySuggestion } from '../../study/services/study-feed.service';
import { FeedEntry } from '../domain/learn-feed.types';
import { LearnFeedDocument, LearnFeedItem, LearnFeedStudy } from '../validation/learn-feed.schemas';

export type LearnFeedEntry = FeedEntry<HeldDocumentItem, StudyMaterialView, StudySuggestion>;

function documentItemOf(document: HeldDocumentItem): LearnFeedDocument {
    return { type: 'document', ...document };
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
    return entry.type === 'dated' ? documentItemOf(entry.item) : studyItemOf(entry.item, entry.suggestion);
}
