import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { InboxItemsApplication } from '../../application/inbox-items.application';
import { itemReceivedPayloadSchema } from '../../validation/spending-inbox.schemas';

@Injectable()
export class InboxItemReaderHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.spendingInbox;
    public readonly type: string = MESSAGE_TYPES.spendingInboxItemReceived;

    public constructor(private readonly items: InboxItemsApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope): Promise<void> {
        const parsed: ReturnType<typeof itemReceivedPayloadSchema.safeParse> = itemReceivedPayloadSchema.safeParse(envelope.payload);
        if (parsed.success) {
            await this.items.readOnArrival(parsed.data.itemId);
        }
    }
}
