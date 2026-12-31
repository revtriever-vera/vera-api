import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { ConnectionsApplication, ItemDeletionDirective } from '../../application/connections.application';
import { runWithDirective } from './run-with-directive';

@Injectable()
export class ItemDeletionHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsItemDeletionRequested;

    public constructor(private readonly application: ConnectionsApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const lastAttempt: boolean = job === undefined || job.attemptsStarted >= job.maxAttempts;
        await runWithDirective(
            async (): Promise<ItemDeletionDirective> => this.application.handlePendingDeletion(envelope.payload, lastAttempt),
            job,
            'bank_item_deletion_failed'
        );
    }
}
