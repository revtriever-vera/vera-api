import { ArgumentsHost } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';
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
});
