import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { StudyTrigger } from '../domain/study.types';

const STUDY_SUGGESTIONS: string = 'study-suggestions';

@Injectable()
export class StudyLogService {
    public constructor(private readonly logService: LogService) {}

    public sourceFailed(source: string, error: unknown): void {
        this.logService.warn({
            message: 'study suggestion source skipped',
            identifier: STUDY_SUGGESTIONS,
            meta: { source, errorName: error instanceof Error ? error.name : 'unknown' }
        });
    }

    public suggested(triggers: readonly StudyTrigger[], suggested: number, durationMs: number): void {
        this.logService.info({
            message: 'study suggestions built',
            identifier: STUDY_SUGGESTIONS,
            meta: { triggers, suggested, durationMs }
        });
    }
}
