import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { CheckRejection } from '../domain/spending-inbox.types';

const LOG_IDENTIFIER: string = 'spending-inbox';

export interface ModelReadFacts {
    readonly itemId: string;
    readonly trigger: string;
    readonly status: string;
    readonly reason: string | null;
}

export interface ReviewFacts {
    readonly itemId: string;
    readonly action: 'confirmed' | 'discarded';
    readonly imports: number;
    readonly inserted: number;
}

export interface StoredCounts {
    readonly itemId: string;
    readonly senderStatus: string;
    readonly attachments: number;
    readonly discarded: number;
    readonly sizeBytes: number;
}

@Injectable()
export class SpendingInboxLogService {
    public constructor(private readonly logService: LogService) {}

    public checked(decision: 'accept' | 'reject', reason: CheckRejection | null): void {
        this.logService.info({ message: 'inbox recipient checked', identifier: LOG_IDENTIFIER, meta: { decision, reason } });
    }

    public refused(reason: CheckRejection): void {
        this.logService.info({ message: 'inbox message refused', identifier: LOG_IDENTIFIER, meta: { reason } });
    }

    public stored(counts: StoredCounts): void {
        this.logService.info({ message: 'inbox message stored', identifier: LOG_IDENTIFIER, meta: { ...counts } });
    }

    public duplicate(itemId: string): void {
        this.logService.info({ message: 'inbox message already stored', identifier: LOG_IDENTIFIER, meta: { itemId } });
    }

    public addressChanged(action: 'created' | 'rotated' | 'enabled' | 'disabled'): void {
        this.logService.info({ message: 'inbox address changed', identifier: LOG_IDENTIFIER, meta: { action } });
    }

    public expiryNotScheduled(itemId: string, errorName: string): void {
        this.logService.warn({ message: 'inbox item expiry not scheduled', identifier: LOG_IDENTIFIER, meta: { itemId, errorName } });
    }

    public expired(itemId: string, removed: number): void {
        this.logService.info({ message: 'inbox item expiry ran', identifier: LOG_IDENTIFIER, meta: { itemId, removed } });
    }

    public arrivalNotPublished(itemId: string, errorName: string): void {
        this.logService.warn({ message: 'inbox item arrival not published', identifier: LOG_IDENTIFIER, meta: { itemId, errorName } });
    }

    public modelRead(facts: ModelReadFacts): void {
        this.logService.info({ message: 'inbox item read by the model', identifier: LOG_IDENTIFIER, meta: { ...facts } });
    }

    public readSkipped(itemId: string, reason: string): void {
        this.logService.info({ message: 'inbox item reading skipped', identifier: LOG_IDENTIFIER, meta: { itemId, reason } });
    }

    public itemSettled(facts: ModelReadFacts): void {
        this.logService.info({ message: 'inbox item status settled', identifier: LOG_IDENTIFIER, meta: { ...facts } });
    }

    public reviewed(facts: ReviewFacts): void {
        this.logService.info({ message: 'inbox item reviewed', identifier: LOG_IDENTIFIER, meta: { ...facts } });
    }

    public senderChanged(action: 'accepted' | 'removed', released: number): void {
        this.logService.info({ message: 'inbox sender changed', identifier: LOG_IDENTIFIER, meta: { action, released } });
    }

    public acceptanceNotPublished(itemId: string, errorName: string): void {
        this.logService.warn({ message: 'inbox item acceptance not published', identifier: LOG_IDENTIFIER, meta: { itemId, errorName } });
    }

    public settingsChanged(readAttachmentsWithModel: boolean): void {
        this.logService.info({ message: 'inbox settings changed', identifier: LOG_IDENTIFIER, meta: { readAttachmentsWithModel } });
    }
}
