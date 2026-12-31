import { Injectable } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { JobMutex } from '../../../../core/queue/job-mutex.decorator';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { HashUtil } from '../../../../shared/utils/hash.util';
import { MalvoWebhookApplication, WebhookDirective } from '../../application/malvo-webhook.application';

const MILLISECONDS: number = 1000;
const LOCK_HASH_LENGTH: number = 32;
const UNKNOWN_ITEM: string = 'unknown';

function itemOf(envelope: unknown): string {
    const itemId: unknown = (envelope as { payload?: { itemId?: unknown } } | null)?.payload?.itemId;
    if (typeof itemId !== 'string' || itemId.trim().length === 0) {
        return UNKNOWN_ITEM;
    }
    return HashUtil.sha256(itemId.toLowerCase()).slice(0, LOCK_HASH_LENGTH);
}

@Injectable()
export class MalvoWebhookHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsWebhookReceived;

    public constructor(
        private readonly application: MalvoWebhookApplication,
        public readonly redis: RedisConnection
    ) {
        super();
    }

    @JobMutex({ lockKey: 'bank-webhook', identify: itemOf })
    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const directive: WebhookDirective = await this.application.process(envelope.payload);
        if (directive.retryAfterSeconds !== null && job !== undefined) {
            await this.delayOrExhaust(directive.retryAfterSeconds, directive.failure, job);
            return;
        }
        if (directive.failure !== null) {
            throw directive.failure instanceof Error ? directive.failure : new Error('bank_webhook_failed');
        }
    }

    private async delayOrExhaust(retryAfterSeconds: number, failure: unknown, job: RunningJob): Promise<void> {
        if (job.attemptsStarted < job.maxAttempts) {
            await job.moveToDelayed(Date.now() + retryAfterSeconds * MILLISECONDS);
            throw new DelayedError('bank webhook delayed for retry');
        }
        throw new UnrecoverableError(failure instanceof Error ? failure.message : 'bank_webhook_failed');
    }
}
