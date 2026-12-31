import { Injectable } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { AuthorizationCheckDirective, ConnectionsApplication } from '../../application/connections.application';

const MILLISECONDS: number = 1000;
const UNKNOWN_CONNECTION: string = 'unknown';

function connectionOf(envelope: unknown): string {
    const connectionId: unknown = (envelope as { payload?: { connectionId?: unknown } } | null)?.payload?.connectionId;
    return typeof connectionId === 'string' ? connectionId : UNKNOWN_CONNECTION;
}

@Injectable()
export class AuthorizationCheckHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested;

    public constructor(
        private readonly application: ConnectionsApplication,
        public readonly redis: RedisConnection
    ) {
        super();
    }

    @JobMutex({ lockKey: 'bank-auth-check', identify: connectionOf })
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
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(Date.now() + retryAfterSeconds * MILLISECONDS);
            throw new DelayedError('bank authorization check delayed for retry');
        }
        throw new UnrecoverableError(failure instanceof Error ? failure.message : 'bank_authorization_check_failed');
    }
}
