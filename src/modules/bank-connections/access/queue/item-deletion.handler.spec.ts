import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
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

function build(directive: ItemDeletionDirective): {
    handler: ItemDeletionHandler;
    handlePendingDeletion: ReturnType<typeof vi.fn>;
} {
    const handlePendingDeletion: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const handler: ItemDeletionHandler = new ItemDeletionHandler({
        handlePendingDeletion
    } as unknown as ConnectionsApplication);
    return { handler, handlePendingDeletion };
}

function job(
    attemptsStarted: number,
    maxAttempts: number = 5
): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn>; yieldToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const yieldToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed, yieldToDelayed }, moveToDelayed, yieldToDelayed };
}

describe('ItemDeletionHandler', () => {
    it('declara a fila bank-connections e o tipo bank-connections.item-deletion.requested', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.item-deletion.requested');
    });

    it('entrega o payload à application e cede via yieldToDelayed sem gastar tentativa quando trava está ocupada', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: 10, failure: null });
        const running = job(1, 5);
        const lastPickup = job(5, 5);

        await free.handler.handle(ENVELOPE, running.job);
        await expect(busy.handler.handle(ENVELOPE, lastPickup.job)).rejects.toBeInstanceOf(DelayedError);

        expect(free.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, false);
        expect(lastPickup.yieldToDelayed).toHaveBeenCalledOnce();
        expect(lastPickup.moveToDelayed).not.toHaveBeenCalled();
    });

    it('sinaliza última tentativa quando job atinge maxAttempts ou falta job, reagenda ou encerra', async () => {
        const noJob = build({ retryAfterSeconds: null, failure: null });
        await noJob.handler.handle(ENVELOPE);
        expect(noJob.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const delayed = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        const retryJob = job(1, 5);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();
        expect(retryJob.yieldToDelayed).not.toHaveBeenCalled();

        const exhausted = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(UnrecoverableError);
        expect(exhausted.handlePendingDeletion).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_item_deletion_failed'
        );
        const lastDirectiveFailure: unknown = await build({ retryAfterSeconds: null, failure })
            .handler.handle(ENVELOPE, job(5, 5).job)
            .catch((error: unknown) => error);
        expect(lastDirectiveFailure).toBeInstanceOf(UnrecoverableError);
        expect((lastDirectiveFailure as Error).message).toBe('down');
    });

    it('rejeição inesperada sobe original antes da última tentativa, vira UnrecoverableError na última e preserva DelayedError', async () => {
        const built = build({ retryAfterSeconds: null, failure: null });
        const dbError: Error = new Error('deletion_db_failed');
        built.handlePendingDeletion.mockRejectedValueOnce(dbError);
        await expect(built.handler.handle(ENVELOPE, job(4, 5).job)).rejects.toBe(dbError);

        built.handlePendingDeletion.mockRejectedValueOnce(dbError);
        const exhausted: unknown = await built.handler.handle(ENVELOPE, job(5, 5).job).catch((error: unknown) => error);
        expect(exhausted).toBeInstanceOf(UnrecoverableError);
        expect((exhausted as Error).message).toBe('deletion_db_failed');

        const delayed: DelayedError = new DelayedError('keep_delayed');
        built.handlePendingDeletion.mockRejectedValueOnce(delayed);
        await expect(built.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBe(delayed);
    });
});
