import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';
import { CheckRejection } from '../domain/spending-inbox.types';

const CHECKS_TOTAL: string = 'vera_spending_inbox_checks_total';
const MESSAGES_TOTAL: string = 'vera_spending_inbox_messages_total';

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
}
