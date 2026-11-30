import { Injectable } from '@nestjs/common';
import { RedisConnection } from '../../../core/queue/redis.connection';
import { IdUtil } from '../../../shared/utils/id.util';
import { ProviderError } from '../domain/market-data.errors';
import { QuoteProviderId } from '../domain/market-data.types';

const LOCK_TTL_MS: number = 30_000;
const RETRY_DELAY_MS: number = 250;
const MAX_ATTEMPTS: number = 40;

function lockKeyOf(provider: QuoteProviderId): string {
    return `market-data:provider-call:${provider}`;
}

async function pause(ms: number): Promise<void> {
    await new Promise<void>((resolve: () => void): void => {
        setTimeout(resolve, ms);
    });
}

@Injectable()
export class ProviderCallLockService {
    public constructor(private readonly redis: RedisConnection) {}

    public async serialized<T>(provider: QuoteProviderId, call: () => Promise<T>): Promise<T> {
        const key: string = lockKeyOf(provider);
        const value: string = IdUtil.newId();
        await this.acquire(key, value);
        try {
            return await call();
        } finally {
            await this.redis.releaseLock(key, value);
        }
    }

    private async acquire(key: string, value: string): Promise<void> {
        for (let attempt: number = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
            if (await this.redis.acquireLock(key, LOCK_TTL_MS, value)) {
                return;
            }
            await pause(RETRY_DELAY_MS);
        }
        throw ProviderError.ofStatus(429);
    }
}
