import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { AuthorizationCheckDirective, ConnectionsApplication } from '../../application/connections.application';
import { AuthorizationCheckHandler } from './authorization-check.handler';

const ENVELOPE: QueueEnvelope = {
    type: 'bank-connections.authorization-check.requested',
    requestId: 'request-1',
    companyId: null,
    occurredAt: new Date().toISOString(),
    trace: {},
    payload: {
        connectionId: 'c1',
        companyId: 'co1',
        authorizationRequestedAt: '2026-12-31T10:00:00.000Z',
        stepMinutes: 10,
        final: false
    }
};

function build(directive: AuthorizationCheckDirective): {
    handler: AuthorizationCheckHandler;
    handleScheduledCheck: ReturnType<typeof vi.fn>;
} {
    const handleScheduledCheck: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const handler: AuthorizationCheckHandler = new AuthorizationCheckHandler({
        handleScheduledCheck
    } as unknown as ConnectionsApplication);
    return { handler, handleScheduledCheck };
}

function job(
    attemptsStarted: number,
    maxAttempts: number = 3
): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn>; yieldToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const yieldToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed, yieldToDelayed }, moveToDelayed, yieldToDelayed };
}

describe('AuthorizationCheckHandler', () => {
    it('declara a fila bank-connections e o tipo da verificação agendada', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.authorization-check.requested');
    });

    it('entrega o payload à application e cede via yieldToDelayed sem gastar tentativa quando trava está ocupada', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: 10, failure: null });
        const running = job(1, 3);
        const lastPickup = job(3, 3);

        await free.handler.handle(ENVELOPE, running.job);
        await expect(busy.handler.handle(ENVELOPE, lastPickup.job)).rejects.toBeInstanceOf(DelayedError);

        expect(free.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, false);
        expect(lastPickup.yieldToDelayed).toHaveBeenCalledOnce();
        expect(lastPickup.moveToDelayed).not.toHaveBeenCalled();
    });

    it('sinaliza última tentativa quando job atinge maxAttempts ou falta job, reagenda ou encerra', async () => {
        const noJob = build({ retryAfterSeconds: null, failure: null });
        await noJob.handler.handle(ENVELOPE);
        expect(noJob.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const delayed = build({ retryAfterSeconds: 45, failure: new Error('rate_limited') });
        const retryJob = job(1, 3);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();
        expect(retryJob.yieldToDelayed).not.toHaveBeenCalled();

        const exhausted = build({ retryAfterSeconds: 45, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(3, 3).job)).rejects.toBeInstanceOf(UnrecoverableError);
        expect(exhausted.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_authorization_check_failed'
        );
        const lastDirectiveFailure: unknown = await build({ retryAfterSeconds: null, failure })
            .handler.handle(ENVELOPE, job(3, 3).job)
            .catch((error: unknown) => error);
        expect(lastDirectiveFailure).toBeInstanceOf(UnrecoverableError);
        expect((lastDirectiveFailure as Error).message).toBe('down');
    });

    it('rejeição de handleScheduledCheck sobe original na quarta tentativa, vira UnrecoverableError na quinta e preserva DelayedError', async () => {
        const built = build({ retryAfterSeconds: null, failure: null });
        const dbError: Error = new Error('check_db_failed');
        built.handleScheduledCheck.mockRejectedValueOnce(dbError);
        await expect(built.handler.handle(ENVELOPE, job(4, 5).job)).rejects.toBe(dbError);

        built.handleScheduledCheck.mockRejectedValueOnce(dbError);
        const exhausted: unknown = await built.handler.handle(ENVELOPE, job(5, 5).job).catch((error: unknown) => error);
        expect(exhausted).toBeInstanceOf(UnrecoverableError);
        expect((exhausted as Error).message).toBe('check_db_failed');

        const delayed: DelayedError = new DelayedError('keep_delayed');
        built.handleScheduledCheck.mockRejectedValueOnce(delayed);
        await expect(built.handler.handle(ENVELOPE, job(5, 5).job)).rejects.toBe(delayed);
    });
});
