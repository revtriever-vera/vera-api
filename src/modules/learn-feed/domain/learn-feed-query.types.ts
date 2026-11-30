import type { HolderFilter } from '../../../shared/holder/holder-filter';
import type { LearnFeedFilter } from './learn-feed.types';

export interface LearnFeedPageQuery {
    readonly cursor: string | null;
    readonly limit: number;
    readonly search: string | null;
    readonly filter: LearnFeedFilter;
    readonly holder: HolderFilter;
}

export type LearnFeedDated<D, R> = ({ readonly type: 'document' } & D) | ({ readonly type: 'review' } & R);
