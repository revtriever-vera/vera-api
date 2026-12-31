import { describe, expect, it, vi } from 'vitest';
import { QueueEnvelope } from '../../../../core/queue/queue.types';
import { ConnectionSyncApplication } from '../../application/connection-sync.application';
import { LegacyPluggyItemHandler } from './legacy-pluggy-item.handler';

const ENVELOPE: QueueEnvelope = {
    type: 'bank-connections.pluggy-item.created',
    requestId: 'req-1',
    companyId: 'co-1',
    occurredAt: new Date().toISOString(),
    trace: {},
    payload: { itemId: '00000000-0000-4000-8000-00000000a001', clientId: null, eventId: null }
};

describe('LegacyPluggyItemHandler', () => {
    it('encerra trabalhos antigos da Pluggy sem efeito e sem erro', async () => {
        const ignoreLegacyJob: ReturnType<typeof vi.fn> = vi.fn();
        const handler: LegacyPluggyItemHandler = new LegacyPluggyItemHandler({
            ignoreLegacyJob
        } as unknown as ConnectionSyncApplication);

        expect(handler.queue).toBe('vera-bank-connections');
        expect(handler.type).toBe('bank-connections.pluggy-item.created');
        await expect(handler.handle(ENVELOPE)).resolves.toBeUndefined();
        expect(ignoreLegacyJob).toHaveBeenCalledWith('bank-connections.pluggy-item.created');
    });
});
