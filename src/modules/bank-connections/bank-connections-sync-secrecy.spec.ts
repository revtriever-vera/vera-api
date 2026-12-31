import { describe, expect, it, vi } from 'vitest';
import { CLIENT_ID, COMPANY_ID, ITEM_NUBANK, SENTINEL, WEBHOOK_SENTINEL } from '../../../test/support/bank-connections-fakes';
import { buildSyncFixture, connectionOf, SyncFixture } from '../../../test/support/bank-sync-fakes';
import { MalvoSession } from './drivers/malvo-session';
import { MalvoAuthRejectedError, MalvoUnavailableError } from './ports/malvo-client.errors';

const API_KEY: string = 'jwt-sentinel-9d2f7c1a-5b3e-4a86-8c0d-aabbccddeeff';
const FOREIGN_OWNER: string = '00000000-0000-4000-8000-00000000dead';

function everythingVisible(fixture: SyncFixture): string {
    return JSON.stringify({
        logs: fixture.logEntries,
        metrics: fixture.metricEntries,
        runs: fixture.runs.rows,
        connections: fixture.connections.rows,
        links: fixture.links.rows,
        accounts: [...fixture.financialAccounts.rows.values()],
        published: fixture.publisher.published
    });
}

async function run(fixture: SyncFixture, index: number = 0, trigger: string = 'daily'): Promise<unknown> {
    return fixture.syncApplication.handle({ connectionId: connectionOf(fixture, index).id, companyId: COMPANY_ID, trigger });
}

describe('sigilo da sincronização', () => {
    it('o apiKey e os segredos não aparecem em log, métrica, execução, vínculo nem payload, no sucesso e nas falhas', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        fixture.seedConnection({ externalItemId: ITEM_NUBANK });
        const foreignConnection = fixture.seedConnection({ externalItemId: '00000000-0000-4000-8000-00000000a099' }, FOREIGN_OWNER);
        fixture.mockDriver.registerItem({
            id: foreignConnection.externalItemId ?? '',
            clientUserId: FOREIGN_OWNER,
            status: 'UPDATED'
        });
        vi.spyOn(fixture.client, 'authenticate').mockResolvedValue(new MalvoSession(API_KEY));
        await fixture.manualApplication.syncOne(connectionOf(fixture).id);
        await fixture.fanoutApplication.handleTick();

        await run(fixture);
        fixture.ingestion.failForAccount = new Set(['account-malvo:nubank-card']);
        await run(fixture);
        vi.spyOn(fixture.client, 'listAccounts').mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 60));
        await run(fixture);
        vi.spyOn(fixture.client, 'getItem').mockRejectedValueOnce(new Error(`falha com ${API_KEY} e ${SENTINEL}`));
        await run(fixture);
        vi.spyOn(fixture.client, 'authenticate').mockRejectedValueOnce(new MalvoAuthRejectedError());
        fixture.authenticator.invalidate();
        await run(fixture);
        await run(fixture, 1);
        vi.spyOn(fixture.client, 'getItem').mockResolvedValueOnce(null);
        await run(fixture);

        const visible: string = everythingVisible(fixture);
        expect(visible).not.toContain(API_KEY);
        expect(visible).not.toContain(SENTINEL);
        expect(visible).not.toContain(WEBHOOK_SENTINEL);
        expect(visible).not.toContain(CLIENT_ID);
        expect(visible).not.toContain('sentinel');
        expect(JSON.stringify(fixture.logEntries)).not.toContain(FOREIGN_OWNER);
        expect(fixture.runs.rows.length).toBeGreaterThanOrEqual(7);
    });

    it('o log da execução não leva descrição, valor, nome, documento nem o Item ID', async () => {
        const fixture: SyncFixture = buildSyncFixture();
        fixture.seedConnection({ externalItemId: ITEM_NUBANK });

        await run(fixture);

        const logged: string = JSON.stringify(fixture.logEntries);
        for (const item of fixture.ingestion.items()) {
            expect(logged).not.toContain(item.description);
            expect(logged).not.toContain(String(item.amountMinor));
        }
        expect(logged).not.toContain(ITEM_NUBANK);
        expect(logged).not.toContain('Maria Souza');
        expect(logged).not.toContain('00000000191');
    });
});
