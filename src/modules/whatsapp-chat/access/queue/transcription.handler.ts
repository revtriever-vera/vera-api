import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { ConversationApplication } from '../../application/conversation.application';
import { parseJob } from '../../validation/parse-job';
import { TranscriptionRequestedPayload, transcriptionRequestedSchema } from '../../validation/whatsapp-chat-jobs.schemas';

@Injectable()
export class TranscriptionRequestedHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.whatsapp;
    public readonly type: string = MESSAGE_TYPES.whatsappTranscriptionRequested;

    public constructor(private readonly application: ConversationApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope): Promise<void> {
        const payload: TranscriptionRequestedPayload | null = parseJob(transcriptionRequestedSchema, envelope.payload);
        if (payload !== null) {
            await this.application.hear(payload);
        }
    }
}
