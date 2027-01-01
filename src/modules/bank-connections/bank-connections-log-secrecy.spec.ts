import { createHmac } from 'node:crypto';
import { ArgumentsHost } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../core/context/app-context.port';
import { AppErrorFilter } from '../../core/http/app-error.filter';
import { LogService } from '../../core/observability/log.service';
import {
    buildFixture,
    CLIENT_ID,
    COMPANY_ID,
    configOf,
    Fixture,
    ITEM_ITAU,
    ITEM_NUBANK,
    SENTINEL,
    WEBHOOK_SENTINEL
} from '../../../test/support/bank-connections-fakes';
import { parseBankConnectionsConfig } from './config/bank-connections.config';
import { MOCK_CONNECTOR_NUBANK } from './drivers/mock-malvo-client.driver';
import { MalvoUnavailableError } from './ports/malvo-client.errors';
import { MalvoAuthenticatorService } from './services/malvo-authenticator.service';

interface Capture {
    readonly lines: unknown[];
    readonly filter: AppErrorFilter;
    readonly bodies: unknown[];
}

function captureFilter(): Capture {
    const lines: unknown[] = [];
    const bodies: unknown[] = [];
    const pino: PinoLogger = {
        info: (...args: unknown[]): number => lines.push(args),
        warn: (...args: unknown[]): number => lines.push(args),
        error: (...args: unknown[]): number => lines.push(args),
        debug: (...args: unknown[]): number => lines.push(args)
    } as unknown as PinoLogger;
    const context: AppContext = { getOrNull: () => ({ requestId: 'request-1', companyId: COMPANY_ID }) } as unknown as AppContext;
    const filter: AppErrorFilter = new AppErrorFilter(context, new LogService(pino, context));
    return { lines, filter, bodies };
}

function respondThrough(capture: Capture, error: unknown): void {
    const sender: { json: (body: unknown) => number } = { json: (body: unknown): number => capture.bodies.push(body) };
    const response: { status: (code: number) => { type: (contentType: string) => typeof sender } } = {
        status: () => ({ type: () => sender })
    };
    capture.filter.catch(error, { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost);
}

async function attempt(capture: Capture, action: () => Promise<unknown>): Promise<unknown> {
    try {
        return await action();
    } catch (error: unknown) {
        respondThrough(capture, error);
        return error;
    }
}

describe('sigilo das credenciais da Malvo', () => {
    it('os segredos da instalação e o Item ID não aparecem em log, métrica, resposta, erro nem export', async () => {
        const capture: Capture = captureFilter();
        const outputs: unknown[] = [];
        const fixture: Fixture = buildFixture();
        const one = fixture.seedConnection({ externalItemId: ITEM_NUBANK, connectorName: 'Nubank' });
        fixture.seedConnection({ externalItemId: ITEM_ITAU, connectorName: 'Itaú' });

        outputs.push(await fixture.connectionsApplication.overview());
        outputs.push(await fixture.exporter.exportAll(COMPANY_ID));
        await fixture.connectionsApplication.disconnect(one.id, false);

        const rejecting: Fixture = buildFixture({ config: { MOCK_MALVO_FORCE_401: true } });
        const rejectingAuth: MalvoAuthenticatorService = new MalvoAuthenticatorService(
            rejecting.client,
            rejecting.availability,
            configOf({ MOCK_MALVO_FORCE_401: true })
        );
        outputs.push(await attempt(capture, () => rejectingAuth.withSession(() => Promise.resolve('never'))));

        const down: Fixture = buildFixture({
            client: {
                authenticate: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                listConnectors: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                createItem: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                reauthorizeItem: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                deleteItem: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                getItem: () => Promise.reject(new MalvoUnavailableError('server_error', 503, null)),
                listAccounts: () => Promise.resolve([]),
                listTransactions: () => Promise.resolve({ items: [], next: null })
            }
        });
        const downAuth: MalvoAuthenticatorService = new MalvoAuthenticatorService(down.client, down.availability, configOf());
        outputs.push(await attempt(capture, () => downAuth.withSession(() => Promise.resolve('never'))));

        const off: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        const offAuth: MalvoAuthenticatorService = new MalvoAuthenticatorService(
            off.client,
            off.availability,
            configOf({ MALVO_DRIVER: 'off' })
        );
        outputs.push(await attempt(capture, () => offAuth.withSession(() => Promise.resolve('never'))));

        const everything: string = JSON.stringify({
            outputs,
            logs: [fixture, rejecting, down, off].map((entry: Fixture) => entry.logCalls),
            metrics: [fixture, rejecting, down, off].map((entry: Fixture) => entry.metricCalls),
            published: [fixture, rejecting, down, off].map((entry: Fixture) => entry.publisher.published),
            filterLines: capture.lines,
            filterBodies: capture.bodies
        });
        expect(everything).not.toContain('vera-sentinel');
        expect(everything).not.toContain(SENTINEL);
        expect(everything).not.toContain(WEBHOOK_SENTINEL);
        expect(everything).not.toContain(CLIENT_ID);
        expect(everything).not.toContain(ITEM_NUBANK);
        expect(capture.bodies.length).toBeGreaterThan(0);
    });

    it('o erro de boot com variável ausente em live cita só o nome da variável e nunca os segredos presentes', () => {
        let caught: unknown = null;
        try {
            parseBankConnectionsConfig({
                MALVO_DRIVER: 'live',
                MALVO_CLIENT_SECRET: SENTINEL,
                MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL
            });
        } catch (error: unknown) {
            caught = error;
        }

        expect(caught).toBeInstanceOf(Error);
        const message: string = (caught as Error).message;
        expect(message).toContain('MALVO_CLIENT_ID');
        expect(message).not.toContain(SENTINEL);
        expect(message).not.toContain(WEBHOOK_SENTINEL);
        expect(message).not.toContain('vera-sentinel');
    });

    it('CPF e authorizationUrl nunca aparecem no banco, em log, fila, métrica, export ou erro', async () => {
        const cpfFormatted: string = '529.982.247-25';
        const cpfDigits: string = '52998224725';
        const authUrl: string = 'https://bank.example/oauth/authorize?oneTime=secret-token-778899';
        const reauthUrl: string = 'https://bank.example/oauth/reauthorize?oneTime=secret-reauth-445566';
        const capture: Capture = captureFilter();
        const fixture: Fixture = buildFixture({ config: { APP_URL: 'https://app.vera.example' } });
        fixture.mockDriver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            authorizationUrl: authUrl
        });

        const started = await fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, cpfFormatted);
        expect(started.authorizationUrl).toBe(authUrl);
        expect(JSON.stringify(started)).not.toContain(cpfFormatted);
        expect(JSON.stringify(started)).not.toContain(cpfDigits);

        const itemId: string = fixture.connections.rows[0]?.externalItemId ?? '';
        fixture.mockDriver.registerItem({
            id: itemId,
            clientUserId: started.connection.id,
            status: 'OUTDATED',
            reauthorizeUrl: reauthUrl,
            reauthorizeStatus: 'LOGIN_IN_PROGRESS'
        });
        await fixture.connectionsApplication.check(started.connection.id);
        const renewed = await fixture.connectionsApplication.reauthorize(started.connection.id);
        expect(renewed.authorizationUrl).toBe(reauthUrl);

        await attempt(capture, () => fixture.connectionsApplication.start(MOCK_CONNECTOR_NUBANK, '529.982.247-26'));
        const overview = await fixture.connectionsApplication.overview();
        const exported = await fixture.exporter.exportAll(COMPANY_ID);

        const persistedAndObserved: string = JSON.stringify({
            rows: fixture.connections.rows,
            overview,
            exported,
            logs: fixture.logCalls,
            metrics: fixture.metricCalls,
            published: fixture.publisher.published,
            filterLines: capture.lines,
            filterBodies: capture.bodies
        });
        expect(persistedAndObserved).not.toContain(cpfFormatted);
        expect(persistedAndObserved).not.toContain(cpfDigits);
        expect(persistedAndObserved).not.toContain('529.982.247-26');
        expect(persistedAndObserved).not.toContain('secret-token-778899');
        expect(persistedAndObserved).not.toContain('secret-reauth-445566');
        expect(persistedAndObserved).not.toContain(authUrl);
        expect(persistedAndObserved).not.toContain(reauthUrl);
    });

    it('segredo do webhook, assinatura, corpo cru com CPF e itemId nunca aparecem em logs, métricas ou erros', async () => {
        const cpf: string = '52998224725';
        const bodyText: string = JSON.stringify({
            event: 'item/updated',
            eventId: 'evt-secrecy-1',
            itemId: ITEM_NUBANK,
            clientUserId: 'ignored-body-owner',
            rawDetail: `titular CPF ${cpf}`
        });
        const timestamp: number = Math.floor(Date.now() / 1000);
        const signature: string = `t=${String(timestamp)},v1=${createHmac('sha256', WEBHOOK_SENTINEL)
            .update(`${String(timestamp)}.${bodyText}`)
            .digest('hex')}`;
        const badSignature: string = `t=${String(timestamp)},v1=deadbeef-assinatura-recusada`;
        const capture: Capture = captureFilter();
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL } });
        const connection = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        fixture.mockDriver.registerItem({ id: ITEM_NUBANK, clientUserId: connection.id, status: 'UPDATED', executionStatus: 'SUCCESS' });

        await attempt(capture, () => fixture.webhookApplication.receive(Buffer.from(bodyText, 'utf8'), badSignature));
        await fixture.webhookApplication.receive(Buffer.from(bodyText, 'utf8'), signature);
        await fixture.webhookApplication.process(fixture.publisher.published[0]?.payload);

        const observed: string = JSON.stringify({
            logs: fixture.logCalls,
            metrics: fixture.metricCalls,
            filterLines: capture.lines,
            filterBodies: capture.bodies
        });
        expect(observed).not.toContain(WEBHOOK_SENTINEL);
        expect(observed).not.toContain('vera-sentinel');
        expect(observed).not.toContain(signature);
        expect(observed).not.toContain(badSignature);
        expect(observed).not.toContain('deadbeef-assinatura-recusada');
        expect(observed).not.toContain(cpf);
        expect(observed).not.toContain('titular CPF');
        expect(observed).not.toContain(ITEM_NUBANK);
        expect(observed).not.toContain('ignored-body-owner');
        expect(JSON.stringify(fixture.publisher.published)).not.toContain(cpf);
        expect(JSON.stringify(fixture.publisher.published)).not.toContain(signature);
        expect(JSON.stringify(fixture.publisher.published)).not.toContain(WEBHOOK_SENTINEL);
    });

    it('exclusão pendente, retentativa esgotada e dono divergente nunca vazam Item ID, dono alheio ou segredo em log ou fila', async () => {
        const foreignOwner: string = '00000000-0000-4000-8000-00000000f099';
        const fixture: Fixture = buildFixture({ config: { MALVO_DRIVER: 'live', MALVO_WEBHOOK_SECRET: WEBHOOK_SENTINEL } });
        const failing = fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const foreign = fixture.seedConnection({ externalItemId: ITEM_ITAU }, foreignOwner);

        vi.spyOn(fixture.client, 'deleteItem').mockRejectedValue(new MalvoUnavailableError('server_error', 503, null));
        await fixture.connectionsApplication.disconnect(failing.id, false);
        const pendingId: string = fixture.pendingDeletions.rows[0]?.id ?? '';
        await fixture.connectionsApplication.handlePendingDeletion({ pendingId }, true);
        await fixture.connectionsApplication.disconnect(foreign.id, false);

        const observed: string = JSON.stringify({
            logs: fixture.logCalls,
            metrics: fixture.metricCalls,
            published: fixture.publisher.published
        });
        expect(observed).not.toContain(ITEM_NUBANK);
        expect(observed).not.toContain(ITEM_ITAU);
        expect(observed).not.toContain(foreignOwner);
        expect(observed).not.toContain(SENTINEL);
        expect(observed).not.toContain(WEBHOOK_SENTINEL);
        expect(observed).not.toContain(CLIENT_ID);
    });
});
