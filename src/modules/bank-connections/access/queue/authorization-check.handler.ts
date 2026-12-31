import { Injectable } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { AuthorizationCheckDirective, ConnectionsApplication } from '../../application/connections.application';

const MILLISECONDS: number = 1000;

@Injectable()
export class AuthorizationCheckHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested;

    public constructor(private readonly application: ConnectionsApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const lastAttempt: boolean = job === undefined || job.attemptsStarted >= job.maxAttempts;
        const directive: AuthorizationCheckDirective = await this.application.handleScheduledCheck(envelope.payload, lastAttempt);
        if (directive.retryAfterSeconds !== null && job !== undefined) {
            await this.delayOrExhaust(directive.retryAfterSeconds, directive.failure, job);
            return;
        }
        if (directive.failure !== null) {
            throw directive.failure instanceof Error ? directive.failure : new Error('bank_authorization_check_failed');
        }
    }

    private async delayOrExhaust(retryAfterSeconds: number, failure: unknown, job: RunningJob): Promise<void> {
        const delayUntil: number = Date.now() + retryAfterSeconds * MILLISECONDS;
        if (failure === null) {
            await (job.yieldToDelayed ? job.yieldToDelayed(delayUntil) : job.moveToDelayed(delayUntil));
            throw new DelayedError('bank authorization check delayed for retry');
        }
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(delayUntil);
            throw new DelayedError('bank authorization check delayed for retry');
        }
        throw new UnrecoverableError(failure instanceof Error ? failure.message : 'bank_authorization_check_failed');
    }
}
