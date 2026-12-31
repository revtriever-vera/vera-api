import { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { RATE_LIMIT_KEY, RateLimitOptions } from '../../../../core/throttle/rate-limit.decorator';
import { REQUIRED_ROLE_KEY } from '../../../identity/services/requires-role.decorator';
import { ConnectionsApplication } from '../../application/connections.application';
import { MalvoWebhookApplication } from '../../application/malvo-webhook.application';
import { ManualSyncApplication } from '../../application/manual-sync.application';
import { UNCONFIGURED_CREDENTIALS } from '../../domain/connection.mapper';
import { ConnectionsController } from './connections.controller';
import { malvoSignatureOf, MalvoWebhookController } from './malvo-webhook.controller';
import { SyncController } from './sync.controller';

function connectionRateLimitOf(method: 'start'): RateLimitOptions {
    const handler: object | undefined = Object.getOwnPropertyDescriptor(ConnectionsController.prototype, method)?.value as
        object | undefined;
    return Reflect.getMetadata(RATE_LIMIT_KEY, handler as object) as RateLimitOptions;
}

function requiredRoleOf(method: 'start' | 'check' | 'reauthorize' | 'disconnect'): string {
    const handler: object | undefined = Object.getOwnPropertyDescriptor(ConnectionsController.prototype, method)?.value as
        object | undefined;
    return Reflect.getMetadata(REQUIRED_ROLE_KEY, handler as object) as string;
}

describe('ConnectionsController', () => {
    function build(): { controller: ConnectionsController; application: Record<string, ReturnType<typeof vi.fn>> } {
        const application: Record<string, ReturnType<typeof vi.fn>> = {
            overview: vi.fn().mockResolvedValue({ credentials: UNCONFIGURED_CREDENTIALS, connections: [] }),
            listInstitutions: vi.fn().mockResolvedValue({ institutions: [] }),
            start: vi.fn().mockResolvedValue({ connection: { id: 'c1' }, authorizationUrl: null }),
            check: vi.fn().mockResolvedValue({ connection: { id: 'c1' } }),
            reauthorize: vi.fn().mockResolvedValue({ connection: { id: 'c1' }, authorizationUrl: 'https://bank.example/reauth' }),
            disconnect: vi.fn().mockResolvedValue(undefined)
        };
        return { controller: new ConnectionsController(application as unknown as ConnectionsApplication), application };
    }

    it('delega listagem, instituições, início, verificação, reautorização e desconexão à application', async () => {
        const { controller, application } = build();

        expect(await controller.overview()).toEqual({ credentials: UNCONFIGURED_CREDENTIALS, connections: [] });
        expect(await controller.listInstitutions()).toEqual({ institutions: [] });
        expect(await controller.start({ connectorId: 612, cpf: '52998224725' })).toEqual({
            connection: { id: 'c1' },
            authorizationUrl: null
        });
        expect(await controller.check({ id: 'c1' })).toEqual({ connection: { id: 'c1' } });
        expect(await controller.reauthorize({ id: 'c1' })).toEqual({
            connection: { id: 'c1' },
            authorizationUrl: 'https://bank.example/reauth'
        });
        await controller.disconnect({ id: 'c1' }, { purgeTransactions: 'true' });

        expect(application['start']).toHaveBeenCalledWith(612, '52998224725');
        expect(application['check']).toHaveBeenCalledWith('c1');
        expect(application['reauthorize']).toHaveBeenCalledWith('c1');
        expect(application['disconnect']).toHaveBeenCalledWith('c1', true);
    });

    it('exige papel editor para iniciar, verificar, renovar e desconectar e limita inícios a 5 por hora por empresa', () => {
        expect(requiredRoleOf('start')).toBe('editor');
        expect(requiredRoleOf('check')).toBe('editor');
        expect(requiredRoleOf('reauthorize')).toBe('editor');
        expect(requiredRoleOf('disconnect')).toBe('editor');

        const startLimit: RateLimitOptions = connectionRateLimitOf('start');
        const subject = { body: {}, params: {}, ip: '203.0.113.7', companyId: 'co1' };
        expect([startLimit.limit, startLimit.windowSeconds]).toEqual([5, 3600]);
        expect(startLimit.identify(subject)).toBe('co1');
        expect(startLimit.identify({ ...subject, companyId: undefined })).toBeNull();
    });
});

function rateLimitOf(method: 'syncOne' | 'syncAll'): RateLimitOptions {
    const handler: object | undefined = Object.getOwnPropertyDescriptor(SyncController.prototype, method)?.value as object | undefined;
    return Reflect.getMetadata(RATE_LIMIT_KEY, handler as object) as RateLimitOptions;
}

describe('SyncController', () => {
    it('delega a sincronização de uma conexão e de todas à application', async () => {
        const application: Record<string, ReturnType<typeof vi.fn>> = {
            syncOne: vi.fn().mockResolvedValue({ queued: true }),
            syncAll: vi.fn().mockResolvedValue({ queued: 2 })
        };
        const controller: SyncController = new SyncController(application as unknown as ManualSyncApplication);

        expect(await controller.syncOne({ id: 'c1' })).toEqual({ queued: true });
        expect(await controller.syncAll()).toEqual({ queued: 2 });

        expect(application['syncOne']).toHaveBeenCalledWith('c1');
    });

    it('limita a sincronização manual por company e conexão (3 em 10 minutos) e a geral por company (2 em 10 minutos)', () => {
        const one: RateLimitOptions = rateLimitOf('syncOne');
        const all: RateLimitOptions = rateLimitOf('syncAll');
        const subject = { body: {}, params: { id: 'c1' }, ip: '203.0.113.7', companyId: 'co1' };

        expect([one.limit, one.windowSeconds, all.limit, all.windowSeconds]).toEqual([3, 600, 2, 600]);
        expect(one.identify(subject)).toBe('co1:c1');
        expect(one.identify({ ...subject, companyId: undefined })).toBeNull();
        expect(one.identify({ ...subject, params: {} })).toBe('co1:');
        expect(all.identify(subject)).toBe('co1');
        expect(all.identify({ ...subject, companyId: undefined })).toBeNull();
    });
});

describe('MalvoWebhookController', () => {
    it('entrega o corpo cru e o cabeçalho Malvo-Signature à application e devolve received', async () => {
        const receive: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
        const controller: MalvoWebhookController = new MalvoWebhookController({ receive } as unknown as MalvoWebhookApplication);
        const rawBody: Buffer = Buffer.from('{"event":"item/updated","eventId":"evt-1"}', 'utf8');
        const request = { rawBody, headers: { 'malvo-signature': 't=1700000000,v1=abc' } };

        expect(await controller.receive(request as never)).toEqual({ received: true });
        expect(receive).toHaveBeenCalledWith(rawBody, 't=1700000000,v1=abc');
    });

    it('extrai Malvo-Signature apenas quando o cabeçalho é string única', () => {
        expect(malvoSignatureOf({ headers: { 'malvo-signature': 't=1,v1=a' } } as unknown as Request)).toBe('t=1,v1=a');
        expect(malvoSignatureOf({ headers: { 'malvo-signature': ['a', 'b'] } } as unknown as Request)).toBeNull();
        expect(malvoSignatureOf({ headers: {} } as unknown as Request)).toBeNull();
    });
});
