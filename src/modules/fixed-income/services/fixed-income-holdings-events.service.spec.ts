import { DiscoveryService } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { LogService } from '../../../core/observability/log.service';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { FixedIncomeHoldingsEventsService } from './fixed-income-holdings-events.service';
import { FixedIncomeTitleRetiredPort } from './fixed-income-title-retired.port';

class RecordingPort extends FixedIncomeTitleRetiredPort {
    public readonly retired: string[] = [];

    public onTitleRetired(titleId: string): Promise<void> {
        this.retired.push(titleId);
        return Promise.resolve();
    }
}

function build(ports: unknown[], options: { companyId?: string; publishError?: Error } = {}) {
    const publish = options.publishError ? vi.fn().mockRejectedValue(options.publishError) : vi.fn().mockResolvedValue(undefined);
    const warn = vi.fn();
    const discovery = { getProviders: () => [{ instance: {} }, ...ports.map((instance: unknown) => ({ instance }))] };
    const service = new FixedIncomeHoldingsEventsService(
        { publish } as unknown as QueuePublisherPort,
        { getOrNull: () => (options.companyId === undefined ? null : { companyId: options.companyId }) } as unknown as AppContext,
        { warn } as unknown as LogService,
        discovery as unknown as DiscoveryService
    );
    return { service, publish, warn };
}

describe('FixedIncomeHoldingsEventsService', () => {
    it('notifies every discovered FixedIncomeTitleRetiredPort when a title is removed', async () => {
        const first = new RecordingPort();
        const second = new RecordingPort();
        const { service } = build([first, second]);

        await service.titleRetired('title-1');

        expect(first.retired).toEqual(['title-1']);
        expect(second.retired).toEqual(['title-1']);
    });

    it('publishes holdings-changed when a company is in context and logs publish failures', async () => {
        const empty = build([]);
        await empty.service.changed();
        expect(empty.publish).not.toHaveBeenCalled();

        const ok = build([], { companyId: 'company-1' });
        await ok.service.changed();
        expect(ok.publish).toHaveBeenCalledTimes(1);

        const failed = build([], { companyId: 'company-1', publishError: new Error('queue down') });
        await failed.service.changed();
        expect(failed.warn).toHaveBeenCalledTimes(1);
    });
});
