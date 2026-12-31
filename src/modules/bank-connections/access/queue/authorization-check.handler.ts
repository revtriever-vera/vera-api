import { Injectable } from '@nestjs/common';
import { QueueEnvelope, QueueHandlerPort, RunningJob } from '../../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES, QueueName } from '../../../../shared/constants/queues.constants';
import { AuthorizationCheckDirective, ConnectionsApplication } from '../../application/connections.application';
import { runWithDirective } from './run-with-directive';

@Injectable()
export class AuthorizationCheckHandler extends QueueHandlerPort {
    public readonly queue: QueueName = QUEUES.bankConnections;
    public readonly type: string = MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested;

    public constructor(private readonly application: ConnectionsApplication) {
        super();
    }

    public async handle(envelope: QueueEnvelope, job?: RunningJob): Promise<void> {
        const lastAttempt: boolean = job === undefined || job.attemptsStarted >= job.maxAttempts;
        await runWithDirective(
            async (): Promise<AuthorizationCheckDirective> => this.application.handleScheduledCheck(envelope.payload, lastAttempt),
            job,
            'bank_authorization_check_failed'
        );
    }
}
