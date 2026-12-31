import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { MalvoWebhookApplication, WebhookDirective } from '../../application/malvo-webhook.application';
import { MalvoWebhookHandler } from './malvo-webhook.handler';

const ENVELOPE: QueueEnvelope = {
    type: 'bank-connections.webhook.received',
    requestId: 'request-1',
    companyId: null,
    occurredAt: new Date().toISOString(),
    trace: {},
    payload: {
        event: 'item/updated',
        eventId: 'evt-1',
        itemId: '00000000-0000-4000-8000-00000000a001'
    }
};

function build(directive: WebhookDirective): {
    handler: MalvoWebhookHandler;
    process: ReturnType<typeof vi.fn>;
} {
    const process: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const handler: MalvoWebhookHandler = new MalvoWebhookHandler({ process } as unknown as MalvoWebhookApplication);
    return { handler, process };
}

function job(
    attemptsStarted: number,
    maxAttempts: number = 5
): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn>; yieldToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const yieldToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed, yieldToDelayed }, moveToDelayed, yieldToDelayed };
}

describe('MalvoWebhookHandler', () => {
    it('declara a fila bank-connections e o tipo bank-connections.webhook.received', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.webhook.received');
    });

    it('entrega o payload à application e cede via yieldToDelayed sem gastar tentativa nem vazar itemId quando trava está ocupada', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: 10, failure: null });
        const running = job(1, 5);
        const lastPickup = job(5, 5);

        await free.handler.handle(ENVELOPE, running.job);
        const delayed: unknown = await busy.handler.handle(ENVELOPE, lastPickup.job).catch((caught: unknown) => caught);

        expect(free.process).toHaveBeenCalledWith(ENVELOPE.payload);
        expect(delayed).toBeInstanceOf(DelayedError);
        expect((delayed as Error).message).not.toContain('00000000-0000-4000-8000-00000000a001');
        expect(lastPickup.yieldToDelayed).toHaveBeenCalledOnce();
        expect(lastPickup.moveToDelayed).not.toHaveBeenCalled();
    });

    it('reagenda com espera, encerra com UnrecoverableError ao esgotar tentativas e propaga falha comum', async () => {
        const delayed = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        const retryJob = job(1, 5);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();
        expect(retryJob.yieldToDelayed).not.toHaveBeenCalled();

        const exhausted = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(UnrecoverableError);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_webhook_failed'
        );
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(
            UnrecoverableError
        );
        await expect(build({ retryAfterSeconds: 10, failure: new Error('x') }).handler.handle(ENVELOPE)).rejects.toThrow('x');

        const throwing = build({ retryAfterSeconds: null, failure: null });
        const dbError: Error = new Error('db_down');
        throwing.process.mockRejectedValueOnce(dbError);
        await expect(throwing.handler.handle(ENVELOPE, job(4, 5).job)).rejects.toBe(dbError);
        throwing.process.mockRejectedValueOnce(dbError);
        await expect(throwing.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(UnrecoverableError);
    });
});
