import { Injectable } from '@nestjs/common';
import { InboxInvalidMessageError, InboxMessageRefusedError } from '../domain/spending-inbox.errors';
import { CheckVerdict } from '../domain/spending-inbox.types';
import { InboundSignatureVerifier } from '../services/inbound-signature.service';
import { InboxAvailability, ReceivingSettings } from '../services/inbox-availability.service';
import { InboxMessageIntake } from '../services/inbox-message-intake.service';
import { InboxVerdictService } from '../services/inbox-verdict.service';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { SpendingInboxMetricsService } from '../services/spending-inbox-metrics.service';
import { CheckBody, CheckResult, ReceiveResult } from '../validation/spending-inbox.schemas';

export interface InboundRequest {
    readonly raw: Buffer;
    readonly signature: string | null;
}

@Injectable()
export class InboundEmailApplication {
    public constructor(
        private readonly availability: InboxAvailability,
        private readonly verifier: InboundSignatureVerifier,
        private readonly verdicts: InboxVerdictService,
        private readonly intake: InboxMessageIntake,
        private readonly logs: SpendingInboxLogService,
        private readonly metrics: SpendingInboxMetricsService
    ) {}

    public assertAvailable(): void {
        this.availability.require();
    }

    public async check(request: InboundRequest, body: CheckBody): Promise<CheckResult> {
        const now: Date = new Date();
        const settings: ReceivingSettings = this.availability.require();
        this.verifier.verify(settings.secret, request.signature, { body: request.raw }, now);
        const verdict: CheckVerdict = await this.verdicts.verdict(body.to, settings.domain, body.rawSize, now);
        const reason: CheckResult['reason'] = verdict.decision === 'reject' ? verdict.reason : null;
        this.logs.checked(verdict.decision, reason);
        this.metrics.checked(verdict.decision, reason);
        return { decision: verdict.decision, reason };
    }

    public async receive(request: InboundRequest, recipient: string | null): Promise<ReceiveResult> {
        const now: Date = new Date();
        const settings: ReceivingSettings = this.availability.require();
        this.verifier.verify(settings.secret, request.signature, { recipient: recipient ?? '', body: request.raw }, now);
        if (recipient === null) {
            throw new InboxInvalidMessageError('missing_recipient');
        }
        const verdict: CheckVerdict = await this.verdicts.verdict(recipient, settings.domain, request.raw.length, now);
        if (verdict.decision === 'reject') {
            this.logs.refused(verdict.reason);
            this.metrics.message('refused');
            throw new InboxMessageRefusedError(verdict.reason);
        }
        return this.intake.store(verdict.companyId, request.raw, now);
    }
}
