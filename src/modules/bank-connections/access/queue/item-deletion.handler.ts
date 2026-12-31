import { Injectable } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { ConnectionsApplication, ItemDeletionDirective } from '../../application/connections.application';

const MILLISECONDS: number = 1000;
const UNKNOWN_PENDING: string = 'unknown';

function pendingOf(envelope: unknown): string {
    const pendingId: unknown = (envelope as { payload?: { pendingId?: unknown } } | null)?.payload?.pendingId;
    return typeof pendingId === 'string' && pendingId.trim().length > 0 ? pendingId : UNKNOWN_PENDING;
}

@Injectable()
export class ItemDeletionHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsItemDeletionRequested;

    public constructor(
        private readonly application: ConnectionsApplication,
        public readonly redis: RedisConnection
    ) {
        super();
    }

    @JobMutex({ lockKey: 'bank-item-delete', identify: pendingOf })
    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const lastAttempt: boolean = job === undefined || job.attemptsStarted >= job.maxAttempts;
        const directive: ItemDeletionDirective = await this.application.handlePendingDeletion(envelope.payload, lastAttempt);
        if (directive.retryAfterSeconds !== null && job !== undefined) {
            await this.delayOrExhaust(directive.retryAfterSeconds, directive.failure, job);
            return;
        }
        if (directive.failure !== null) {
            throw directive.failure instanceof Error ? directive.failure : new Error('bank_item_deletion_failed');
        }
    }

    private async delayOrExhaust(retryAfterSeconds: number, failure: unknown, job: RunningJob): Promise<void> {
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(Date.now() + retryAfterSeconds * MILLISECONDS);
            throw new DelayedError('bank item deletion delayed for retry');
        }
        throw new UnrecoverableError(failure instanceof Error ? failure.message : 'bank_item_deletion_failed');
    }
}
