import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { RedisConnection } from '../../../../core/queue/redis.connection';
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

function build(
    directive: AuthorizationCheckDirective,
    acquired: boolean = true
): {
    handler: AuthorizationCheckHandler;
    handleScheduledCheck: ReturnType<typeof vi.fn>;
    acquireLock: ReturnType<typeof vi.fn>;
} {
    const handleScheduledCheck: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(directive);
    const acquireLock: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(acquired);
    const redis: RedisConnection = { acquireLock, releaseLock: vi.fn().mockResolvedValue(true) } as unknown as RedisConnection;
    const handler: AuthorizationCheckHandler = new AuthorizationCheckHandler(
        { handleScheduledCheck } as unknown as ConnectionsApplication,
        redis
    );
    return { handler, handleScheduledCheck, acquireLock };
}

function job(attemptsStarted: number, maxAttempts: number = 3): { job: RunningJob; moveToDelayed: ReturnType<typeof vi.fn> } {
    const moveToDelayed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    return { job: { id: 'job-1', attemptsStarted, maxAttempts, moveToDelayed }, moveToDelayed };
}

describe('AuthorizationCheckHandler', () => {
    it('declara a fila bank-connections e o tipo da verificação agendada', () => {
        const { handler } = build({ retryAfterSeconds: null, failure: null });

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.authorization-check.requested');
    });

    it('entrega o payload à application, trava por conexão com mutex e cede quando ocupada', async () => {
        const free = build({ retryAfterSeconds: null, failure: null });
        const busy = build({ retryAfterSeconds: null, failure: null }, false);
        const { job: running, moveToDelayed } = job(1);

        await free.handler.handle(ENVELOPE, running);
        await expect(busy.handler.handle(ENVELOPE, running)).rejects.toBeInstanceOf(DelayedError);

        expect(free.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, false);
        expect(free.acquireLock.mock.calls[0]?.[0]).toBe('bank-auth-check:c1');
        expect(busy.handleScheduledCheck).not.toHaveBeenCalled();
        expect(moveToDelayed).toHaveBeenCalledOnce();
    });

    it('sinaliza última tentativa quando job atinge maxAttempts ou falta job, reagenda ou encerra', async () => {
        const { handler: neutral, acquireLock, handleScheduledCheck: neutralCheck } = build({ retryAfterSeconds: null, failure: null });
        await neutral.handle({ ...ENVELOPE, payload: {} }, job(1).job);
        expect(acquireLock.mock.calls[0]?.[0]).toBe('bank-auth-check:unknown');
        expect(neutralCheck).toHaveBeenCalledWith({}, false);

        const noJob = build({ retryAfterSeconds: null, failure: null });
        await noJob.handler.handle(ENVELOPE);
        expect(noJob.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const delayed = build({ retryAfterSeconds: 45, failure: new Error('rate_limited') });
        const retryJob = job(1, 3);
        await expect(delayed.handler.handle(ENVELOPE, retryJob.job)).rejects.toBeInstanceOf(DelayedError);
        expect(retryJob.moveToDelayed).toHaveBeenCalledOnce();

        const exhausted = build({ retryAfterSeconds: 45, failure: new Error('rate_limited') });
        await expect(exhausted.handler.handle(ENVELOPE, job(3, 3).job)).rejects.toBeInstanceOf(UnrecoverableError);
        expect(exhausted.handleScheduledCheck).toHaveBeenCalledWith(ENVELOPE.payload, true);

        const failure: Error = new Error('down');
        await expect(build({ retryAfterSeconds: null, failure }).handler.handle(ENVELOPE, job(1).job)).rejects.toBe(failure);
        await expect(build({ retryAfterSeconds: null, failure: 'texto' }).handler.handle(ENVELOPE, job(1).job)).rejects.toThrow(
            'bank_authorization_check_failed'
        );
    });
});
