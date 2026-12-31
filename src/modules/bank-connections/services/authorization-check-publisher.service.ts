import { Injectable } from '@nestjs/common';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { MESSAGE_TYPES, QUEUES } from '../../../shared/constants/queues.constants';
import {
    AUTHORIZATION_CHECK_ATTEMPTS,
    AUTHORIZATION_CHECK_BACKOFF_MS,
    AUTHORIZATION_CHECK_MINUTES,
    AuthorizationCheckPayload,
    StaleAwaitingConnection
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
        for (const stepMinutes of AUTHORIZATION_CHECK_MINUTES) {
            await this.publishStep(connectionId, companyId, requestedAt, stepMinutes, stepMinutes === lastStep);
        }
    }

    public async publishFinalNow(connections: readonly StaleAwaitingConnection[]): Promise<void> {
        const lastStep: number = AUTHORIZATION_CHECK_MINUTES.at(-1) ?? 60;
        for (const entry of connections) {
            await this.publishStep(entry.id, entry.companyId, entry.authorizationRequestedAt, lastStep, true, 0);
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

    private async publishStep(
        connectionId: string,
        companyId: string,
        requestedAt: Date,
        stepMinutes: number,
        final: boolean,
        delayMs: number = stepMinutes * MINUTE_MS
    ): Promise<void> {
        const payload: AuthorizationCheckPayload = {
            connectionId,
            companyId,
            authorizationRequestedAt: requestedAt.toISOString(),
            stepMinutes,
            final
        };
        try {
            await this.publisher.publish(QUEUES.bankConnections, MESSAGE_TYPES.bankConnectionsAuthorizationCheckRequested, payload, {
                jobId: authorizationCheckJobId(connectionId, requestedAt, stepMinutes),
                delayMs,
                attempts: AUTHORIZATION_CHECK_ATTEMPTS,
                backoffDelayMs: AUTHORIZATION_CHECK_BACKOFF_MS,
                replaceExisting: true
            });
        } catch (error: unknown) {
            this.logs.authorizationCheckPublishFailed(connectionId, stepMinutes, error);
        }
    }
}
