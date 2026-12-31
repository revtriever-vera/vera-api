import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AppContext } from '../../../core/context/app-context.port';
import { MissingTenantContextError } from '../../../core/database/database.errors';
import { RedisConnection } from '../../../core/queue/redis.connection';
import { IdUtil } from '../../../shared/utils/id.util';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { errorNameOf } from '../domain/sync-failure';
import { BankConnectionsLogService } from './bank-connections-log.service';

export type LockOutcome<T> = { readonly acquired: true; readonly value: T } | { readonly acquired: false };

const CONNECTION_LOCK_PREFIX: string = 'bank-auth:connection:';
const CONNECTOR_LOCK_PREFIX: string = 'bank-auth:connector:';
const LOCK_CALL_BUDGET: number = 16;
const LOCK_BUFFER_MS: number = 15_000;

@Injectable()
export class BankConnectionLockService {
    public constructor(
        private readonly redis: RedisConnection,
        private readonly context: AppContext,
        private readonly logs: BankConnectionsLogService,
        @Inject(bankConnectionsConfig.KEY) private readonly config: ConfigType<typeof bankConnectionsConfig>
    ) {}

    public async runForConnection<T>(connectionId: string, work: () => Promise<T>): Promise<LockOutcome<T>> {
        return this.runWithKey(`${CONNECTION_LOCK_PREFIX}${connectionId.trim().toLowerCase()}`, work);
    }

    public async runForConnector<T>(connectorId: number, work: () => Promise<T>): Promise<LockOutcome<T>> {
        const companyId: string | undefined = this.context.getOrNull()?.companyId;
        if (companyId === undefined) {
            throw new MissingTenantContextError('BankConnections');
        }
        return this.runWithKey(`${CONNECTOR_LOCK_PREFIX}${companyId.trim().toLowerCase()}:${String(connectorId)}`, work);
    }

    private ttlMs(): number {
        return this.config.MALVO_HTTP_TIMEOUT_MS * LOCK_CALL_BUDGET + LOCK_BUFFER_MS;
    }

    private async runWithKey<T>(key: string, work: () => Promise<T>): Promise<LockOutcome<T>> {
        const token: string = IdUtil.newId();
        if (!(await this.redis.acquireLock(key, this.ttlMs(), token))) {
            return { acquired: false };
        }
        try {
            return { acquired: true, value: await work() };
        } finally {
            await this.releaseSafely(key, token);
        }
    }

    private async releaseSafely(key: string, token: string): Promise<void> {
        try {
            await this.redis.releaseLock(key, token);
        } catch (error: unknown) {
            this.logs.lockReleaseFailed(errorNameOf(error));
        }
    }
}
