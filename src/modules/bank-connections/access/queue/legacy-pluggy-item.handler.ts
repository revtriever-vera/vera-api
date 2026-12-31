import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { ConnectionSyncApplication } from '../../application/connection-sync.application';

@Injectable()
export class LegacyPluggyItemHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsPluggyItemCreated;

    public constructor(private readonly application: ConnectionSyncApplication) {
        super();
    }

    public handle(envelope: QueueEnvelope): Promise<void> {
        this.application.ignoreLegacyJob(envelope.type);
        return Promise.resolve();
    }
}
