import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { ConnectionsApplication, ItemDeletionDirective } from '../../application/connections.application';
import { ItemDeletionHandler } from './item-deletion.handler';

const PENDING_ID: string = '00000000-0000-4000-8000-00000000d001';

const ENVELOPE: QueueEnvelope = {
    type: 'bank-connections.item-deletion.requested',
    requestId: 'request-1',
    companyId: null,
    occurredAt: new Date().toISOString(),
    trace: {},
    payload: { pendingId: PENDING_ID }
};

function build(
    directive: ItemDeletionDirective,
    acquired: boolean = true
): {
    handler: ItemDeletionHandler;
    handlePendingDeletion: ReturnType<typeof vi.fn>;
    acquireLock: ReturnType<typeof vi.fn>;
} {
    const handlePendingDeletion: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const acquireLock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(acquired);
    const redis: RedisConnection = { acquireLock, releaseLock: vi.fn().mockResolvedValue(true) } as unknown as RedisConnection;
    const handler: ItemDeletionHandler = new ItemDeletionHandler({ handlePendingDeletion } as unknown as ConnectionsApplication, redis);
    return { handler, handlePendingDeletion, acquireLock };
}

function job(attemptsStarted: number, maxAttempts: number = 5): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed }, moveToDelayed };
}

describe('ItemDeletionHandler', () => {
    it('declara a fila bank-connections e o tipo bank-connections.item-deletion.requested', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.item-deletion.requested');
    });

    it('entrega o payload à application, trava por pendingId com mutex e cede quando outro worker já processa', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: null, failure: null }, false);
        const { job: running, moveToDelayed } = job(1);

        await free.handler.handle(ENVELOPE, running);
        await expect(busy.handler.handle(ENVELOPE, running)).rejects.toBeInstanceOf(DelayedError);

        expect(free.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, false);
        expect(free.acquireLock.mock.calls[0]?.[0]).toBe(`bank-item-delete:${PENDING_ID}`);
        expect(busy.handlePendingDeletion).not.toHaveBeenCalled();
        expect(moveToDelayed).toHaveBeenCalledOnce();
    });

    it('usa chave neutra sem pendingId, sinaliza última tentativa, reagenda com espera ou encerra em falha', async () => {
        const { handler: neutral, acquireLock } = build({ retryAfterSeconds: null, failure: null });
        await neutral.handle({ ...ENVELOPE, payload: { pendingId: '   ' } }, job(1).job);
        expect(acquireLock.mock.calls[0]?.[0]).toBe('bank-item-delete:unknown');

        const noJob = build({ retryAfterSeconds: null, failure: null });
        await noJob.handler.handle(ENVELOPE);
        expect(noJob.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const delayed = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        const retryJob = job(1, 5);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();

        const exhausted = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(UnrecoverableError);
        expect(exhausted.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_item_deletion_failed'
        );
    });
});
