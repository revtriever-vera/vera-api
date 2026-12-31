import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, QueueWorkerOptions, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { ConnectionSyncApplication, SyncDirective } from '../../application/connection-sync.application';
import { bankConnectionsConfig } from '../../config/bank-connections.config';

const SYNC_CONCURRENCY: number = 2;
const LIMITER_WINDOW_MS: number = 60_000;
const MILLISECONDS: number = 1000;
const UNKNOWN_CONNECTION: string = 'unknown';

function connectionOf(envelope: unknown): string {
    const connectionId: unknown = (envelope as { payload?: { connectionId?: unknown } } | null)?.payload?.connectionId;
    return typeof connectionId === 'string' ? connectionId : UNKNOWN_CONNECTION;
}

@Injectable()
export class ConnectionSyncHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsSyncRequested;
    public override readonly workerOptions: QueueWorkerOptions;

    public constructor(
        private readonly application: ConnectionSyncApplication,
        public readonly redis: RedisConnection,
        @Inject(bankConnectionsConfig.KEY) config: ConfigType<typeof bankConnectionsConfig>
    ) {
        super();
        this.workerOptions = {
            concurrency: SYNC_CONCURRENCY,
            limiter: { max: config.MALVO_SYNC_JOBS_PER_MINUTE, duration: LIMITER_WINDOW_MS }
        };
    }

    @JobMutex({ lockKey: 'bank-sync', identify: connectionOf })
    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const directive: SyncDirective = await this.application.handle(envelope.payload);
        if (directive.retryAfterSeconds !== null && job !== undefined) {
            await this.delayOrExhaust(directive.retryAfterSeconds, directive.failure, job);
            return;
        }
        if (directive.failure !== null) {
            throw this.failureToThrow(directive.failure, job);
        }
    }

    private async delayOrExhaust(retryAfterSeconds: number, failure: unknown, job: RunningJob): Promise<void> {
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(Date.now() + retryAfterSeconds * MILLISECONDS);
            throw new DelayedError('bank sync delayed for retry');
        }
        throw new UnrecoverableError(failure instanceof Error ? failure.message : 'bank_sync_failed');
    }

    private failureToThrow(failure: unknown, job: RunningJob | undefined): Error {
        const error: Error = failure instanceof Error ? failure : new Error('bank_sync_failed');
        if (job !== undefined && job.attemptsStarted >= job.maxAttempts) {
            return new UnrecoverableError(error.message);
        }
        return error;
    }
}
