import { Injectable } from '@nestjs/common';
import { SpendingCutsService } from '../../spending-cuts/services/spending-cuts.service';
import { MonthlySummary, SpendingSummaryService } from '../../spending-summary/services/spending-summary.service';
import { GeneratedSummaryKind } from '../domain/summary.types';
import { AiContext, BuiltContext } from '../domain/context/ai-context.types';
import { serializeContext } from '../domain/context/context-hash';
import { AiAssistantLogService } from '../services/ai-assistant-log.service';
import { AiAssistantMetricsService } from '../services/ai-assistant-metrics.service';
import { AiConsentService } from '../services/ai-consent.service';
import { SummarySubjectService } from '../services/summary-subject.service';
import { AiContextBuilderService } from '../services/ai-context-builder.service';
import { MonthlyReviewSourceRegistry } from '../services/monthly-review-source.registry';
import { MonthlyReviewSourceView } from '../services/monthly-review-source.port';
import { PayloadQuery } from '../validation/ai-payload.schemas';

export interface AiPayloadView {
    readonly kind: GeneratedSummaryKind;
    readonly noticeVersion: number;
    readonly payload: AiContext;
}

@Injectable()
export class AiPayloadApplication {
    public constructor(
        private readonly summaries: SpendingSummaryService,
        private readonly cuts: SpendingCutsService,
        private readonly subjects: SummarySubjectService,
        private readonly consent: AiConsentService,
        private readonly builder: AiContextBuilderService,
        private readonly reviews: MonthlyReviewSourceRegistry,
        private readonly logs: AiAssistantLogService,
        private readonly metrics: AiAssistantMetricsService
    ) {}

    public async build(query: PayloadQuery): Promise<AiPayloadView | null> {
        const built: BuiltContext<AiContext> | null = await this.builtFor(query);
        if (built === null) {
            return null;
        }
        const bytes: number = Buffer.byteLength(serializeContext(built.payload));
        this.logs.payloadBuilt(query.kind, bytes);
        this.metrics.contextBytes(query.kind, bytes);
        return { kind: query.kind, noticeVersion: (await this.consent.policy()).noticeVersion, payload: built.payload };
    }

    private async builtFor(query: PayloadQuery): Promise<BuiltContext<AiContext> | null> {
        if (query.kind === 'portfolio') {
            return this.subjects.portfolioContext(query.contributionMinor);
        }
        if (query.kind === 'monthly_review') {
            return this.monthlyReview(query.month);
        }
        const summary: MonthlySummary = await this.summaries.build(query.month ?? null);
        if (!summary.hasData) {
            return null;
        }
        return query.kind === 'month' ? this.builder.month(summary) : this.builder.cuts(this.cuts.compute(summary, query.goalBps));
    }

    private async monthlyReview(month: string | undefined): Promise<BuiltContext<AiContext> | null> {
        const source: MonthlyReviewSourceView | null = month === undefined ? null : await this.reviews.of(month);
        return source === null ? null : this.builder.monthlyReview(source.review, source.labels);
    }
}
