import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import {
    AUTHORIZATION_CHECK_ATTEMPTS,
    AUTHORIZATION_CHECK_BACKOFF_MS,
    AUTHORIZATION_CHECK_MINUTES,
    AuthorizationCheckPayload
} from '../domain/bank-connections.types';
import { BankConnectionsLogService } from './bank-connections-log.service';

const MINUTE_MS: number = 60_000;

export function authorizationVersionOf(requestedAt: Date): string {
    return String(requestedAt.getTime());
}

export function authorizationCheckJobId(connectionId: string, requestedAt: Date, stepMinutes: number): string {
    return `bank-auth-check-${connectionId}-${authorizationVersionOf(requestedAt)}-${String(stepMinutes)}m`;
}

@Injectable()
export class AuthorizationCheckPublisherService {
    public constructor(
        private readonly publisher: QueuePublisherPort,
        private readonly logs: BankConnectionsLogService
    ) {}

    public async schedule(connectionId: string, companyId: string, requestedAt: Date): Promise<void> {
        const lastStep: number | undefined = AUTHORIZATION_CHECK_MINUTES.at(-1);
        const requestedIso: string = requestedAt.toISOString();
        for (const stepMinutes of AUTHORIZATION_CHECK_MINUTES) {
            await this.publishStep(
                { connectionId, companyId, authorizationRequestedAt: requestedIso, stepMinutes, final: stepMinutes === lastStep },
                requestedAt
            );
        }
    }

    public async cancel(connectionId: string, requestedAt: Date | null): Promise<void> {
        if (requestedAt === null) {
            return;
        }
        for (const stepMinutes of AUTHORIZATION_CHECK_MINUTES) {
            await this.publisher.remove(QUEUES.bankConnections, authorizationCheckJobId(connectionId, requestedAt, stepMinutes));
        }
    }

    private async publishStep(payload: AuthorizationCheckPayload, requestedAt: Date): Promise<void> {
        try {
            await this.publisher.publish(QUEUES.bankConnections, MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested, payload, {
                jobId: authorizationCheckJobId(payload.connectionId, requestedAt, payload.stepMinutes),
                delayMs: payload.stepMinutes * MINUTE_MS,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            });
        } catch (error: unknown) {
            this.logs.authorizationCheckPublishFailed(payload.connectionId, payload.stepMinutes, error);
        }
    }
}
