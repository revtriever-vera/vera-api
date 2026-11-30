import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { LearnFeedFilter } from '../domain/learn-feed.types';

const LEARN_FEED: string = 'learn-feed';

export interface LearnFeedServed {
    readonly filter: LearnFeedFilter;
    readonly searched: boolean;
    readonly firstPage: boolean;
    readonly items: number;
    readonly documents: number;
    readonly reviews: number;
    readonly hasMore: boolean;
    readonly durationMs: number;
}

@Injectable()
export class LearnFeedLogService {
    public constructor(private readonly logService: LogService) {}

    public served(page: LearnFeedServed): void {
        this.logService.info({ message: 'learn feed page served', identifier: LEARN_FEED, meta: { ...page } });
    }
}
