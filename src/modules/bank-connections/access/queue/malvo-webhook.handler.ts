import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { MalvoWebhookApplication, WebhookDirective } from '../../application/malvo-webhook.application';
import { runWithDirective } from './run-with-directive';

@Injectable()
export class MalvoWebhookHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsWebhookReceived;

    public constructor(private readonly application: MalvoWebhookApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        await runWithDirective(
            async (): Promise<WebhookDirective> => this.application.process(envelope.payload),
            job,
            'bank_webhook_failed'
        );
    }
}
