import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';
import { CheckRejection } from '../domain/spending-inbox.types';

const CHECKS_TOTAL: string = 'vera_spending_inbox_checks_total';
const MESSAGES_TOTAL: string = 'vera_spending_inbox_messages_total';
const MODEL_READS_TOTAL: string = 'vera_spending_inbox_model_reads_total';
const ITEMS_SETTLED_TOTAL: string = 'vera_spending_inbox_items_settled_total';
const REVIEWS_TOTAL: string = 'vera_spending_inbox_reviews_total';

export type MessageOutcome = 'stored' | 'duplicate' | 'refused' | 'invalid';

@Injectable()
export class SpendingInboxMetricsService {
    public constructor(private readonly metrics: MetricsService) {}

    public checked(decision: 'accept' | 'reject', reason: CheckRejection | null): void {
        this.metrics.count(CHECKS_TOTAL, { decision, reason: reason ?? 'none' });
    }

    public message(outcome: MessageOutcome): void {
        this.metrics.count(MESSAGES_TOTAL, { outcome });
    }

    public itemSettled(trigger: string, status: string, reason: string | null): void {
        this.metrics.count(ITEMS_SETTLED_TOTAL, { trigger, status, reason: reason ?? 'none' });
    }

    public reviewed(action: 'confirmed' | 'discarded' | 'sender_accepted' | 'sender_removed'): void {
        this.metrics.count(REVIEWS_TOTAL, { action });
    }

    public modelRead(trigger: string, status: string, reason: string | null): void {
        this.metrics.count(MODEL_READS_TOTAL, { trigger, status, reason: reason ?? 'none' });
    }
}
