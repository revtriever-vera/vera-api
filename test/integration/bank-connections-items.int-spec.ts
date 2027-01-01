import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockMalvoClientDriver } from '../../src/modules/bank-connections/drivers/mock-malvo-client.driver';
import { MalvoAvailabilityService } from '../../src/modules/bank-connections/services/malvo-availability.service';
import { AccountDataRegistry } from '../../src/modules/identity/services/account-data.registry';
import { FinancialAccountService } from '../../src/modules/transactions/services/financial-account.service';
import { QUEUES } from '../../src/shared/constants/queues.constants';
import { Account, AllocationHarness } from './support/allocation-harness';
import { CapturingPublisher } from './support/queue';

const CONNECTIONS: string = '/spending/connections';
const NUBANK_ITEM: string = '00000000-0000-4000-8000-00000000a001';
const ITAU_ITEM: string = '00000000-0000-4000-8000-00000000a002';
const LEGACY_ITEM: string = '00000000-0000-4000-8000-00000000b001';

interface ConnectionBody {
    readonly id: string;
    readonly itemIdHint: string;
    readonly status: string;
    readonly statusReason: string | null;
    readonly connectorName: string | null;
    readonly institutionLogoUrl: string | null;
    readonly syncing: boolean;
    readonly accounts: { accountId: string; name: string; kind: string; numberLast4: string | null }[];
    readonly lastRun: { trigger: string; status: string; inserted: number } | null;
}

interface OverviewBody {
    readonly credentials: {
        readonly configured: boolean;
        readonly clientIdHint: string | null;
        readonly status: string | null;
        readonly lastVerifiedAt: string | null;
        readonly updatedAt: string | null;
    };
    readonly connections: ConnectionBody[];
}

interface ProblemBody {
    readonly type: string;
}

function restoreDriver(previous: string | undefined): void {
    if (previous === undefined) {
        delete process.env['MALVO_DRIVER'];
        return;
    }
    process.env['MALVO_DRIVER'] = previous;
}

async function seedConnection(
    harness: AllocationHarness,
    companyId: string,
    provider: 'malvo' | 'pluggy',
    externalItemId: string,
    connectorName: string = 'Nubank'
): Promise<string> {
    const id: string = crypto.randomUUID();
    await harness.pg.query(
        `INSERT INTO "BankConnections" ("id", "companyId", "provider", "externalItemId", "connectorName", "institutionLogoUrl", "status", "providerStatus")
         VALUES ($1, $2, $3, $4, $5, $6, 'active', 'UPDATED')`,
        [id, companyId, provider, externalItemId, connectorName, 'https://logos.example/connectors/nubank.png']
    );
    return id;
}

describe('bank connections items', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let previousDriver: string | undefined;

    beforeAll(async () => {
        previousDriver = process.env['MALVO_DRIVER'];
        process.env['MALVO_DRIVER'] = 'live';
        harness = await AllocationHarness.start('bank_items', publisher);
    });

    afterAll(async () => {
        try {
            await harness.stop();
        } finally {
            restoreDriver(previousDriver);
        }
    });

    it('AllocationHarness força MALVO_DRIVER=mock mesmo quando o ambiente traz live', () => {
        expect(harness.app.get(MalvoAvailabilityService, { strict: false }).driver).toBe('mock');
    });

    it('exige sessão e não expõe mais as rotas legadas de credenciais, colagem, connect-token nem webhook da Pluggy', async () => {
        const account: Account = await harness.signUp('rotas');
        const id: string = crypto.randomUUID();

        expect((await harness.call(null, 'GET', CONNECTIONS)).status).toBe(401);
        expect((await harness.call(null, 'GET', `${CONNECTIONS}/institutions`)).status).toBe(401);
        expect((await harness.call(null, 'POST', CONNECTIONS, {})).status).toBe(401);
        expect((await harness.call(null, 'POST', `${CONNECTIONS}/${id}/check`)).status).toBe(401);
        expect((await harness.call(null, 'POST', `${CONNECTIONS}/${id}/reauthorize`)).status).toBe(401);
        expect((await harness.call(null, 'DELETE', `${CONNECTIONS}/${id}`)).status).toBe(401);
        expect((await harness.call(null, 'POST', `${CONNECTIONS}/sync`)).status).toBe(401);
        expect((await harness.call(null, 'POST', `${CONNECTIONS}/${id}/sync`)).status).toBe(401);

        expect((await harness.call(account.token, 'PUT', `${CONNECTIONS}/credentials`, {})).status).toBe(404);
        expect((await harness.call(account.token, 'POST', CONNECTIONS, { itemIds: [NUBANK_ITEM] })).status).toBe(400);
        expect((await harness.call(account.token, 'POST', `${CONNECTIONS}/connect-token`, {})).status).toBe(404);
        expect((await harness.call(null, 'POST', '/webhooks/pluggy/qualquer-token', {})).status).toBe(404);
        expect((await harness.call(null, 'POST', '/webhooks/malvo', {})).status).toBe(404);
    });

    it('lista conexões da Malvo com credentials.configured=false e oculta conexões legadas da Pluggy', async () => {
        const account: Account = await harness.signUp('lista');
        const malvoId: string = await seedConnection(harness, account.company.id, 'malvo', NUBANK_ITEM, 'Nubank');
        await seedConnection(harness, account.company.id, 'pluggy', LEGACY_ITEM, 'Legado Pluggy');
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const linked = await harness.inCompany(account.company.id, async () =>
            accounts.upsertProviderAccount({
                provider: 'malvo',
                externalId: 'malvo:nubank-card',
                kind: 'credit_card',
                name: 'Nubank Cartão',
                numberLast4: '4321',
                currency: 'BRL'
            })
        );
        await harness.pg.query(
            'INSERT INTO "BankConnectionAccounts" ("id","companyId","connectionId","accountId","externalAccountId") VALUES (gen_random_uuid(),$1,$2,$3,$4)',
            [account.company.id, malvoId, linked.id, 'nubank-card']
        );
        await harness.pg.query(
            `INSERT INTO "BankSyncRuns" ("id","companyId","connectionId","trigger","status","inserted") VALUES (gen_random_uuid(),$1,$2,'initial','running',5)`,
            [account.company.id, malvoId]
        );

        const overview = await harness.call<OverviewBody>(account.token, 'GET', CONNECTIONS);

        expect(overview.status).toBe(200);
        expect(overview.body.credentials).toEqual({
            configured: false,
            clientIdHint: null,
            status: null,
            lastVerifiedAt: null,
            updatedAt: null
        });
        expect(overview.body.connections).toHaveLength(1);
        expect(overview.body.connections[0]).toMatchObject({
            id: malvoId,
            itemIdHint: '0000…a001',
            connectorName: 'Nubank',
            institutionLogoUrl: expect.stringMatching(/^\/spending\/institution-logos\/[\w-]+\.[0-9a-f]{64}$/) as string,
            syncing: true,
            accounts: [{ accountId: linked.id, name: 'Nubank Cartão', kind: 'credit_card', numberLast4: '4321' }],
            lastRun: { trigger: 'initial', status: 'running', inserted: 5 }
        });
        expect(JSON.stringify(overview.body)).not.toContain(NUBANK_ITEM);
        expect(JSON.stringify(overview.body)).not.toContain('Legado Pluggy');
    });

    it('desconecta sem apagar o histórico, com purge apaga as contas e recusa conexão legada da Pluggy', async () => {
        const account: Account = await harness.signUp('remover');
        const first: string = await seedConnection(harness, account.company.id, 'malvo', NUBANK_ITEM, 'Nubank');
        const second: string = await seedConnection(harness, account.company.id, 'malvo', ITAU_ITEM, 'Itaú');
        const legacy: string = await seedConnection(harness, account.company.id, 'pluggy', LEGACY_ITEM, 'Legado');
        const mockDriver: MockMalvoClientDriver = harness.app.get(MockMalvoClientDriver, { strict: false });
        mockDriver.bindOwner(NUBANK_ITEM, first);
        mockDriver.bindOwner(ITAU_ITEM, second);
        const accounts: FinancialAccountService = harness.app.get(FinancialAccountService, { strict: false });
        const keep = await harness.inCompany(account.company.id, async () =>
            accounts.upsertProviderAccount({ provider: 'malvo', externalId: 'malvo:k1', kind: 'checking', name: 'Fica', currency: 'BRL' })
        );
        const purge = await harness.inCompany(account.company.id, async () =>
            accounts.upsertProviderAccount({ provider: 'malvo', externalId: 'malvo:p1', kind: 'checking', name: 'Some', currency: 'BRL' })
        );
        for (const [connectionId, accountId, externalId] of [
            [first, keep.id, 'k1'],
            [second, purge.id, 'p1']
        ] as const) {
            await harness.pg.query(
                'INSERT INTO "BankConnectionAccounts" ("id","companyId","connectionId","accountId","externalAccountId") VALUES (gen_random_uuid(),$1,$2,$3,$4)',
                [account.company.id, connectionId, accountId, externalId]
            );
        }

        expect((await harness.call(account.token, 'DELETE', `${CONNECTIONS}/${first}`)).status).toBe(204);
        expect((await harness.call(account.token, 'DELETE', `${CONNECTIONS}/${first}`)).status).toBe(404);
        expect((await harness.call(account.token, 'DELETE', `${CONNECTIONS}/${legacy}`)).status).toBe(404);
        expect((await harness.call(account.token, 'DELETE', `${CONNECTIONS}/${second}?purgeTransactions=true`)).status).toBe(204);

        const states = await harness.pg.query<{ id: string; deletedAt: Date | null }>(
            'SELECT "id","deletedAt" FROM "FinancialAccounts" WHERE "companyId" = $1',
            [account.company.id]
        );
        expect(states.rows.find((row) => row.id === keep.id)?.deletedAt).toBeNull();
        expect(states.rows.find((row) => row.id === purge.id)?.deletedAt).not.toBeNull();
        expect(mockDriver.deletedItemIds()).toEqual(expect.arrayContaining([NUBANK_ITEM.toLowerCase(), ITAU_ITEM.toLowerCase()]));
        const pendingAfterMock = await harness.pg.query<{ total: number }>('SELECT count(*)::int AS total FROM "BankPendingItemDeletions"');
        expect(pendingAfterMock.rows[0]?.total).toBe(0);
        expect((await harness.call<OverviewBody>(account.token, 'GET', CONNECTIONS)).body.connections).toEqual([]);
    });

    it('isola as companies: B não vê nem remove as conexões de A e o eraser da tabela legada segue funcionando', async () => {
        const owner: Account = await harness.signUp('dona');
        const outsider: Account = await harness.signUp('intrusa');
        const connectionId: string = await seedConnection(harness, owner.company.id, 'malvo', NUBANK_ITEM, 'Nubank');
        await harness.pg.query(
            `INSERT INTO "PluggyCredentials" ("id", "companyId", "sealed", "sealerDriver", "clientIdHint", "status", "lastVerifiedAt")
             VALUES (gen_random_uuid(), $1, 'legacy-sealed', 'local', '3f9a…a5b6', 'valid', now()),
                    (gen_random_uuid(), $2, 'legacy-sealed-b', 'local', '1111…2222', 'valid', now())`,
            [owner.company.id, outsider.company.id]
        );

        const seen = await harness.call<OverviewBody>(outsider.token, 'GET', CONNECTIONS);
        const removed = await harness.call<ProblemBody>(outsider.token, 'DELETE', `${CONNECTIONS}/${connectionId}`);

        expect(seen.body.connections).toEqual([]);
        expect(removed).toMatchObject({ status: 404, body: { type: 'connections.connection_not_found' } });
        expect((await harness.call<OverviewBody>(owner.token, 'GET', CONNECTIONS)).body.connections).toHaveLength(1);

        const registry: AccountDataRegistry = harness.app.get(AccountDataRegistry, { strict: false });
        const erased = await harness.inCompany(owner.company.id, async () => registry.eraseAll(owner.company.id));
        expect(erased).toContainEqual({ area: 'pluggy_credentials', erased: 1 });
        const leftOwner = await harness.pg.query('SELECT 1 FROM "PluggyCredentials" WHERE "companyId" = $1', [owner.company.id]);
        const leftOutsider = await harness.pg.query('SELECT 1 FROM "PluggyCredentials" WHERE "companyId" = $1', [outsider.company.id]);
        expect(leftOwner.rowCount).toBe(0);
        expect(leftOutsider.rowCount).toBe(1);
    });
});

describe('bank connections com MALVO_DRIVER=off', () => {
    const publisher: CapturingPublisher = new CapturingPublisher();
    let harness: AllocationHarness;
    let previousDriver: string | undefined;

    beforeAll(async () => {
        previousDriver = process.env['MALVO_DRIVER'];
        harness = await AllocationHarness.start('bank_items_off', publisher, [], { MALVO_DRIVER: 'off' });
    });

    afterAll(async () => {
        try {
            await harness.stop();
        } finally {
            restoreDriver(previousDriver);
        }
    });

    it('sincronizar responde 503 provider_disabled, mas listar, desconectar e excluir conta seguem funcionando', async () => {
        const owner: Account = await harness.signUp('off-mode');
        const connectionId: string = await seedConnection(harness, owner.company.id, 'malvo', NUBANK_ITEM, 'Nubank');

        const institutions = await harness.call<ProblemBody>(owner.token, 'GET', `${CONNECTIONS}/institutions`);
        const start = await harness.call<ProblemBody>(owner.token, 'POST', CONNECTIONS, { connectorId: 612, cpf: '529.982.247-25' });
        const check = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/check`);
        const reauth = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/reauthorize`);
        const syncAll = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/sync`);
        const syncOne = await harness.call<ProblemBody>(owner.token, 'POST', `${CONNECTIONS}/${connectionId}/sync`);
        expect(institutions).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect(start).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect(check).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect(reauth).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect(syncAll).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect(syncOne).toMatchObject({ status: 503, body: { type: 'connections.provider_disabled' } });
        expect((await harness.call(null, 'POST', '/webhooks/malvo', {})).status).toBe(404);
        expect(publisher.published.filter((entry) => entry.queue === QUEUES.bankConnections)).toHaveLength(0);

        const listed = await harness.call<OverviewBody>(owner.token, 'GET', CONNECTIONS);
        expect(listed.status).toBe(200);
        expect(listed.body.credentials.configured).toBe(false);
        expect(listed.body.connections).toHaveLength(1);

        expect((await harness.call(owner.token, 'DELETE', `${CONNECTIONS}/${connectionId}`)).status).toBe(204);
        const pendingAfterDisconnect = await harness.pg.query<{ connectionId: string; externalItemId: string; reason: string }>(
            'SELECT "connectionId", "externalItemId", "reason" FROM "BankPendingItemDeletions" WHERE "connectionId" = $1',
            [connectionId]
        );
        expect(pendingAfterDisconnect.rows).toEqual([{ connectionId, externalItemId: NUBANK_ITEM, reason: 'disconnected' }]);

        expect((await harness.call(owner.token, 'DELETE', '/account', { confirmEmail: owner.user.email })).status).toBe(204);
        const pendingAfterAccountDelete = await harness.pg.query<{ connectionId: string; externalItemId: string; reason: string }>(
            'SELECT "connectionId", "externalItemId", "reason" FROM "BankPendingItemDeletions" WHERE "connectionId" = $1',
            [connectionId]
        );
        expect(pendingAfterAccountDelete.rows).toEqual([{ connectionId, externalItemId: NUBANK_ITEM, reason: 'account_deleted' }]);
        expect(publisher.published.filter((entry) => entry.queue === QUEUES.bankConnections)).toHaveLength(0);
    });
});
