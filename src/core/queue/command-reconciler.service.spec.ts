import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryService } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { Queue } from 'bullmq';
import { CommandKey } from '../../shared/constants/commands.constants';
import { QUEUES, QueueName } from '../../shared/constants/queues.constants';
import { BaseCommand } from './base.command';
import { CommandReconcilerService } from './command-reconciler.service';
import { DEFAULT_JOB_OPTIONS, QUEUE_STREAMS_OPTIONS, SCHEDULED_JOB_RETENTION } from './queue-retention';
import { QueueLogService } from './queue-log.service';
import { RedisConnection } from './redis.connection';

const upsertJobScheduler: ReturnType<typeof vi.fn> = vi.hoisted(() => vi.fn());
const getJobSchedulers: ReturnType<typeof vi.fn> = vi.hoisted(() => vi.fn());

vi.mock('bullmq', async (importOriginal: () => Promise<Record<string, unknown>>) => {
    const actual: Record<string, unknown> = await importOriginal();
    return {
        ...actual,
        Queue: vi.fn().mockImplementation((name: string) => ({
            name,
            on: vi.fn(),
            close: vi.fn().mockResolvedValue(undefined),
            upsertJobScheduler,
            getJobSchedulers,
            removeJobScheduler: vi.fn().mockResolvedValue(undefined)
        }))
    };
});

class TestCommand extends BaseCommand {
    public constructor(
        public readonly key: CommandKey,
        public readonly type: string,
        public readonly pattern: string,
        public readonly queue: QueueName = QUEUES.billing
    ) {
        super();
    }
}

function reconcilerFor(commands: BaseCommand[]): CommandReconcilerService {
    const discovery: DiscoveryService = {
        getProviders: (): InstanceWrapper[] => commands.map((instance: BaseCommand) => ({ instance }) as InstanceWrapper)
    } as DiscoveryService;
    const redis: RedisConnection = { connection: {} } as RedisConnection;
    const logs: QueueLogService = {
        commandScheduled: vi.fn(),
        commandOrphanRemoved: vi.fn(),
        commandRegistrationFailed: vi.fn(),
        connectionFailed: vi.fn()
    } as unknown as QueueLogService;
    return new CommandReconcilerService(discovery, redis, logs);
}

describe('CommandReconcilerService retention', () => {
    beforeEach(() => {
        upsertJobScheduler.mockReset().mockResolvedValue(undefined);
        getJobSchedulers.mockReset().mockResolvedValue([]);
        vi.mocked(Queue).mockClear();
    });

    it('stores the retention of a finished job in the template, so a cron job leaves Redis ten minutes after it succeeds', async () => {
        const command: TestCommand = new TestCommand('alpha-command' as CommandKey, 'alpha.requested', '*/5 * * * *');

        await reconcilerFor([command]).onApplicationBootstrap();

        expect(upsertJobScheduler).toHaveBeenCalledWith('alpha-command', expect.anything(), {
            name: 'alpha.requested',
            data: expect.anything(),
            opts: SCHEDULED_JOB_RETENTION
        });
        expect(SCHEDULED_JOB_RETENTION).toEqual({
            removeOnComplete: { age: 600, count: 1000 },
            removeOnFail: { age: 604_800, count: 1000 }
        });
    });

    it('creates its queues with default job options and capped events stream length', async () => {
        const command: TestCommand = new TestCommand('alpha-command' as CommandKey, 'alpha.requested', '*/5 * * * *');

        await reconcilerFor([command]).onApplicationBootstrap();

        expect(vi.mocked(Queue)).toHaveBeenCalledWith(
            QUEUES.billing,
            expect.objectContaining({ defaultJobOptions: DEFAULT_JOB_OPTIONS, streams: QUEUE_STREAMS_OPTIONS })
        );
    });
});
