import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
import { HashUtil } from '../../../../shared/utils/hash.util';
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
        itemId: 'item-1'
    }
};

function build(
    directive: WebhookDirective,
    acquired: boolean = true
): {
    handler: MalvoWebhookHandler;
    process: ReturnType<typeof vi.fn>;
    acquireLock: ReturnType<typeof vi.fn>;
} {
    const process: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const acquireLock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(acquired);
    const redis: RedisConnection = { acquireLock, releaseLock: vi.fn().mockResolvedValue(true) } as unknown as RedisConnection;
    const handler: MalvoWebhookHandler = new MalvoWebhookHandler({ process } as unknown as MalvoWebhookApplication, redis);
    return { handler, process, acquireLock };
}

function job(attemptsStarted: number, maxAttempts: number = 5): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed }, moveToDelayed };
}

describe('MalvoWebhookHandler', () => {
    it('declara a fila bank-connections e o tipo bank-connections.webhook.received', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.webhook.received');
    });

    it('entrega o payload à application, trava por itemId com mutex e cede quando outro aviso do mesmo item roda', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: null, failure: null }, false);
        const { job: running, moveToDelayed } = job(1);

        await free.handler.handle(ENVELOPE, running);
        await expect(busy.handler.handle(ENVELOPE, running)).rejects.toBeInstanceOf(DelayedError);

        expect(free.process).toHaveBeenCalledWith(ENVELOPE.payload);
        expect(free.acquireLock.mock.calls[0]?.[0]).toBe(`bank-webhook:${HashUtil.sha256('item-1').slice(0, 32)}`);
        expect(busy.process).not.toHaveBeenCalled();
        expect(moveToDelayed).toHaveBeenCalledOnce();
    });

    it('usa hash do itemId na chave do mutex sem vazar o id no lock nem no DelayedError', async () => {
        const itemId: string = '00000000-0000-4000-8000-00000000a001';
        const lower = build({ retryAfterSeconds: null, failure: null });
        const upper = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: null, failure: null }, false);

        await lower.handler.handle({ ...ENVELOPE, payload: { event: 'item/updated', eventId: 'e1', itemId } }, job(1).job);
        await upper.handler.handle(
            { ...ENVELOPE, payload: { event: 'item/updated', eventId: 'e2', itemId: itemId.toUpperCase() } },
            job(1).job
        );
        const delayedError: unknown = await busy.handler
            .handle({ ...ENVELOPE, payload: { event: 'item/updated', eventId: 'e3', itemId } }, job(1).job)
            .catch((caught: unknown) => caught);

        const expectedKey: string = `bank-webhook:${HashUtil.sha256(itemId).slice(0, 32)}`;
        expect(lower.acquireLock.mock.calls[0]?.[0]).toBe(expectedKey);
        expect(upper.acquireLock.mock.calls[0]?.[0]).toBe(expectedKey);
        expect(expectedKey).not.toContain(itemId);
        expect(delayedError).toBeInstanceOf(DelayedError);
        expect((delayedError as Error).message).not.toContain(itemId);
        expect((delayedError as Error).message).not.toContain(itemId.toUpperCase());

        const blank = build({ retryAfterSeconds: null, failure: null });
        await blank.handler.handle({ ...ENVELOPE, payload: { event: 'item/updated', eventId: 'e4', itemId: '   ' } }, job(1).job);
        expect(blank.acquireLock.mock.calls[0]?.[0]).toBe('bank-webhook:unknown');
    });

    it('usa chave neutra sem itemId, reagenda com espera, encerra ao esgotar tentativas e propaga falha comum', async () => {
        const { handler: neutral, acquireLock } = build({ retryAfterSeconds: null, failure: null });
        await neutral.handle({ ...ENVELOPE, payload: {} }, job(1).job);
        expect(acquireLock.mock.calls[0]?.[0]).toBe('bank-webhook:unknown');

        const delayed = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        const retryJob = job(1, 5);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();

        const exhausted = build({ retryAfterSeconds: 30, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBeInstanceOf(UnrecoverableError);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_webhook_failed'
        );
        await expect(build({ retryAfterSeconds: 10, failure: new Error('x') }).handler.handle(ENVELOPE)).rejects.toThrow('x');
    });
});
