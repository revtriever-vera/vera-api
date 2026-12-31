import { DelayedError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope, RunningJob } from '../../../../core/queue/queue.types';
import { NoticeDeliveryApplication } from '../../application/notice-delivery.application';
import { NoticeDeliveryHandler } from './notice-delivery.handler';

const PAYLOAD: { companyId: string; userId: string; date: string } = {
    companyId: '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e1f',
    userId: '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e2f',
    date: '2026-11-27'
};

function envelope(payload: unknown): QueueEnvelope {
    return { type: 'notices.delivery.due', requestId: 'r', companyId: null, occurredAt: '', trace: {}, payload };
}

function job(moveToDelayed: (at: number) => Promise<void> = vi.fn().mockResolvedValue(undefined)): RunningJob {
    return { id: 'j', attemptsStarted: 1, maxAttempts: 5, moveToDelayed, yieldToDelayed: vi.fn().mockResolvedValue(undefined) };
}

describe('NoticeDeliveryHandler', () => {
    it('runs the delivery of the person and moves the job to the window when it ran outside it', async () => {
        const at: Date = new Date('2026-11-27T12:00:00Z');
        const deliver = vi.fn().mockResolvedValueOnce({ deferUntil: null }).mockResolvedValueOnce({ deferUntil: at });
        const handler: NoticeDeliveryHandler = new NoticeDeliveryHandler({ deliver } as unknown as NoticeDeliveryApplication);
        const moveToDelayed = vi.fn().mockResolvedValue(undefined);
        const running: RunningJob = job(moveToDelayed);

        await handler.handle(envelope(PAYLOAD), running);
        await expect(handler.handle(envelope(PAYLOAD), running)).rejects.toBeInstanceOf(DelayedError);

        expect(deliver).toHaveBeenCalledWith(PAYLOAD.companyId, PAYLOAD.userId, PAYLOAD.date);
        expect(moveToDelayed).toHaveBeenCalledWith(at.getTime());
    });

    it('ignores a payload it cannot read and gives up the delivery once the attempts run out', async () => {
        const deliver = vi.fn();
        const abandon = vi.fn().mockResolvedValue(undefined);
        const handler: NoticeDeliveryHandler = new NoticeDeliveryHandler({ deliver, abandon } as unknown as NoticeDeliveryApplication);
        const error: Error = new Error('down');

        await handler.handle(envelope({ companyId: 'x' }), job());
        await handler.handleJobFailure(envelope(PAYLOAD), error);
        await handler.handleJobFailure(envelope({}), error);

        expect(deliver).not.toHaveBeenCalled();
        expect(abandon).toHaveBeenCalledTimes(1);
        expect(abandon).toHaveBeenCalledWith(PAYLOAD.companyId, PAYLOAD.userId, PAYLOAD.date, error);
    });
});
