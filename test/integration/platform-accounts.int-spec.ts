import { AddressInfo, Server } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { authenticator } from 'otplib';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import { AppModule } from '../../src/app.module';
import { AppContext } from '../../src/core/context/app-context.port';
import { InvalidGoogleTokenError } from '../../src/modules/identity/domain/identity.errors';
import { LoginProvider, SocialIdentity } from '../../src/modules/identity/domain/identity.types';
import { SocialIdentityVerifierPort } from '../../src/modules/identity/ports/social-identity-verifier.port';
import { GoogleIdentityVerifier } from '../../src/modules/identity/services/google-identity.verifier';
import { PlatformSeedService } from '../../src/modules/identity/services/platform-seed.service';
import { accountDataSchema } from '../../src/modules/platform-admin/validation/platform-accounts.schemas';
import { AuditEntryView, auditListSchema } from '../../src/modules/platform-admin/validation/platform-audit.schemas';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';
import { isolateRedisForWorker } from './support/queue';

class FakeGoogle extends SocialIdentityVerifierPort {
    public readonly provider: LoginProvider = 'google';
    public enabled: boolean = true;
    private readonly known: Map<string, SocialIdentity> = new Map<string, SocialIdentity>();

    public register(identity: Partial<SocialIdentity> & { subject: string }): string {
        const credential: string = `fake-google-credential-${crypto.randomUUID()}`;
        this.known.set(credential, { provider: 'google', email: null, emailVerified: true, name: null, ...identity });
        return credential;
    }

    public verify(credential: string): Promise<SocialIdentity> {
        const identity: SocialIdentity | undefined = this.known.get(credential);
        return identity ? Promise.resolve(identity) : Promise.reject(new InvalidGoogleTokenError());
    }
}

interface LoginBody {
    readonly accessToken: string;
    readonly user: { id: string; companyId: string };
}

interface ProblemBody {
    readonly type: string;
}

interface AccessBody {
    readonly accountId: string;
    readonly summary?: { people: readonly { email: string }[]; account: { plan: string } };
    readonly data?: Record<string, unknown>;
}

interface SupportAccessBody {
    readonly items: readonly { operatorName: string | null; reason: string; layers: readonly string[] }[];
}

const GOOGLE: FakeGoogle = new FakeGoogle();

describe('contas e acesso com motivo (hospedada)', () => {
    let app: INestApplication;
    let origin: string;
    let isolated: IsolatedDatabase;
    let pg: Client;
    let adminToken: string;
    let adminUser: LoginBody['user'];
    let customerToken: string;
    let customerCompanyId: string;
    const adminEmail: string = `admin-${crypto.randomUUID()}@example.test`;
    const customerEmail: string = `cliente-${crypto.randomUUID()}@example.test`;

    function request(method: string, path: string, body?: unknown, token?: string): Promise<Response> {
        return fetch(`${origin}${path}`, {
            method,
            headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
    }

    async function viewedCount(): Promise<number> {
        const rows = await pg.query<{ total: string }>(`SELECT count(*) AS total FROM "PlatformAuditLog" WHERE action = 'account.viewed'`);
        return Number(rows.rows[0]?.total);
    }

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('platform_accounts');
        process.env['DATABASE_URL'] = isolated.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        process.env['DEPLOYMENT_MODE'] = 'hosted';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(GoogleIdentityVerifier)
            .useValue(GOOGLE)
            .compile();
        app = testing.createNestApplication();
        app.use(cookieParser());
        await app.init();
        await app.listen(0);
        origin = `http://127.0.0.1:${String(((app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        await app.get(AppContext).run({ requestId: 'seed', locale: 'pt-BR' }, async () => app.get(PlatformSeedService).seed(adminEmail));
        const step = (await (
            await request('POST', '/auth/google', {
                idToken: GOOGLE.register({ subject: 'g-admin', email: adminEmail, name: 'Admin' }),
                audience: 'admin'
            })
        ).json()) as { setupToken: string };
        const enrolled = (await (await request('POST', '/auth/totp/enroll', { setupToken: step.setupToken })).json()) as { secret: string };
        const login = (await (
            await request('POST', '/auth/totp/activate', { setupToken: step.setupToken, code: authenticator.generate(enrolled.secret) })
        ).json()) as LoginBody;
        adminToken = login.accessToken;
        adminUser = login.user;
        const customer = (await (
            await request('POST', '/auth/google', {
                idToken: GOOGLE.register({ subject: 'g-cliente', email: customerEmail, name: 'Cora Cliente' })
            })
        ).json()) as LoginBody;
        customerToken = customer.accessToken;
        customerCompanyId = customer.user.companyId;
    });

    afterAll(async () => {
        await pg.end();
        await app.close();
        await isolated.drop();
    });

    beforeEach(async () => {
        await pg.query('DELETE FROM "Throttles"');
    });

    it('lista as contas só com metadados, sem a company de sistema, e mostra os números', async () => {
        const list = (await (await request('GET', '/platform/accounts', undefined, adminToken)).json()) as {
            items: { id: string; plan: string }[];
            total: number;
        };
        const overview = (await (await request('GET', '/platform/overview', undefined, adminToken)).json()) as {
            accounts: { total: number };
            plans: { free: number; trialsWithCard: number; trialsWithoutCard: number; pastDue: number };
            revenue: { estimatedMonthlyCents: number };
        };

        expect(list.items.map((item) => item.id)).toEqual([customerCompanyId]);
        expect(list.items[0]?.plan).toBe('free');
        expect(overview.accounts.total).toBe(1);
        expect(overview.plans.free).toBe(1);
        expect(overview.plans).toMatchObject({ trialsWithCard: 0, trialsWithoutCard: 0, pastDue: 0 });
        expect(overview.revenue.estimatedMonthlyCents).toBe(0);
    });

    describe('tela nova por conta', () => {
        let accountId: string;
        let token: string;
        let path: string;

        beforeEach(async () => {
            const subject: string = crypto.randomUUID();
            const idToken: string = GOOGLE.register({ subject, email: `${subject}@example.test`, name: 'Cliente' });
            const login = (await (await request('POST', '/auth/google', { idToken })).json()) as LoginBody;
            accountId = login.user.companyId;
            token = login.accessToken;
            path = `/platform/accounts/${accountId}/new-vera`;
        });

        async function screenOf(accessToken: string): Promise<boolean> {
            const response: Response = await request('GET', '/auth/me', undefined, accessToken);
            expect(response.status).toBe(200);
            return ((await response.json()) as { newVeraEnabled: boolean }).newVeraEnabled;
        }

        async function changes(): Promise<AuditEntryView[]> {
            const audit: Response = await request('GET', '/platform/audit', undefined, adminToken);
            const { items } = auditListSchema.parse(await audit.json());
            return items.filter((item) => item.action === 'account.new_vera_changed' && item.targetCompanyId === accountId);
        }

        it('o admin liga só para a conta escolhida, sem novo login, e a auditoria identifica o operador e a mudança', async () => {
            expect(await screenOf(token)).toBe(false);
            const response: Response = await request('PATCH', path, { enabled: true }, adminToken);

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ accountId, previousEnabled: null, enabled: true, conflict: false });
            expect(await screenOf(token)).toBe(true);
            expect(await screenOf(customerToken)).toBe(false);
            expect(await changes()).toMatchObject([{ operatorUserId: adminUser.id, meta: { previousEnabled: null, enabled: true } }]);

            const off: Response = await request('PATCH', path, { enabled: false }, adminToken);
            expect(await off.json()).toEqual({ accountId, previousEnabled: true, enabled: false, conflict: false });
            expect(await screenOf(token)).toBe(false);
            const exported: Response = await request('GET', '/account/export', undefined, token);
            expect(await exported.json()).toMatchObject({ account: { company: { newVeraEnabled: false } } });
        });

        it('volta ao padrão, aceita repetição e preserva a escolha mais recente ao desfazer', async () => {
            await request('PATCH', path, { enabled: true }, adminToken);
            const undo = { enabled: null, expectedEnabled: true };
            const restored: Response = await request('PATCH', path, undo, adminToken);
            expect(await restored.json()).toEqual({ accountId, previousEnabled: true, enabled: null, conflict: false });
            expect(await screenOf(token)).toBe(false);
            const repeated: Response = await request('PATCH', path, undo, adminToken);
            expect(await repeated.json()).toMatchObject({ previousEnabled: null, enabled: null, conflict: false });
            await request('PATCH', path, { enabled: false, expectedEnabled: null }, adminToken);
            const conflict: Response = await request('PATCH', path, undo, adminToken);
            expect(await conflict.json()).toEqual({ accountId, previousEnabled: false, enabled: false, conflict: true });
            expect(await changes()).toHaveLength(3);
        });

        it('recusa o dono da conta, inclusive pelas preferências e pelos módulos, e exige autenticação', async () => {
            const denied: Response = await request('PATCH', path, { enabled: true }, token);
            expect(denied.status).toBe(403);
            expect(await denied.json()).toMatchObject({ type: 'identity.platform_only' });
            expect((await request('PATCH', path, { enabled: true })).status).toBe(401);
            expect((await request('PATCH', '/account/modules', { newVeraEnabled: true }, token)).status).toBe(400);
            expect((await request('PATCH', '/auth/me/preferences', { newVeraEnabled: true }, token)).status).toBe(400);
            expect(await screenOf(token)).toBe(false);
            expect(await changes()).toEqual([]);
        });

        it('recusa escolha inválida e contas inexistentes, excluídas ou da plataforma', async () => {
            for (const body of [{}, { enabled: 'false' }, { enabled: true, extra: true }]) {
                expect((await request('PATCH', path, body, adminToken)).status).toBe(400);
            }
            await pg.query('UPDATE "Companies" SET "deletedAt" = now() WHERE id = $1', [accountId]);
            for (const id of [crypto.randomUUID(), adminUser.companyId, accountId]) {
                const response: Response = await request('PATCH', `/platform/accounts/${id}/new-vera`, { enabled: true }, adminToken);
                expect(response.status).toBe(404);
                expect(await response.json()).toMatchObject({ type: 'platform.account_not_found' });
            }
            expect(await changes()).toEqual([]);
        });

        it('reverte a escolha se o banco recusar a auditoria', async () => {
            await pg.query(
                `ALTER TABLE "PlatformAuditLog" ADD CONSTRAINT reject_screen_change CHECK (action <> 'account.new_vera_changed') NOT VALID`
            );
            try {
                const response: Response = await request('PATCH', path, { enabled: true }, adminToken);
                expect(response.status).toBe(500);
                expect(await screenOf(token)).toBe(false);
                expect(await changes()).toEqual([]);
            } finally {
                await pg.query('ALTER TABLE "PlatformAuditLog" DROP CONSTRAINT reject_screen_change');
            }
        });
    });

    it('abre resumo e dados com motivo, grava account.viewed e o Dono vê o acesso, sem chaves nem conversas', async () => {
        const before: number = await viewedCount();

        const response: Response = await request(
            'POST',
            `/platform/accounts/${customerCompanyId}/access`,
            { reason: 'Cliente pediu ajuda com a carteira', layers: ['summary', 'data'] },
            adminToken
        );
        const body = (await response.json()) as AccessBody;

        expect(response.status).toBe(200);
        expect(body.summary?.people.map((person) => person.email)).toEqual([customerEmail]);
        expect(body.summary?.account.plan).toBe('free');
        const dataKeys: string[] = Object.keys(body.data ?? {});
        expect(dataKeys).toContain('goals');
        expect(dataKeys).not.toContain('whatsapp');
        expect(dataKeys).not.toContain('ai_summaries');
        expect(JSON.stringify(body)).not.toMatch(/clientIdHint|itemIdHint|cardLast4/);
        expect(await viewedCount()).toBe(before + 1);
        const seen = (await (await request('GET', '/account/support-access', undefined, customerToken)).json()) as SupportAccessBody;
        expect(seen.items[0]).toEqual(
            expect.objectContaining({
                operatorName: expect.any(String) as string,
                reason: 'Cliente pediu ajuda com a carteira',
                layers: ['summary', 'data']
            })
        );
    });

    it('sem motivo, com motivo curto ou sem camadas responde 400 e não audita', async () => {
        const before: number = await viewedCount();
        const path: string = `/platform/accounts/${customerCompanyId}/access`;

        const noReason: Response = await request('POST', path, { layers: ['summary'] }, adminToken);
        const shortReason: Response = await request('POST', path, { reason: 'oi', layers: ['summary'] }, adminToken);
        const noLayers: Response = await request('POST', path, { reason: 'Verificar cobrança', layers: [] }, adminToken);

        expect([noReason.status, shortReason.status, noLayers.status]).toEqual([400, 400, 400]);
        expect(await viewedCount()).toBe(before);
    });

    it('conta inexistente, a de sistema ou id inválido não abrem nada nem auditam', async () => {
        const before: number = await viewedCount();
        const platformId: string = (await pg.query<{ id: string }>(`SELECT id FROM "Companies" WHERE "isPlatform" = true`)).rows[0]
            ?.id as string;
        const input: unknown = { reason: 'Verificar cobrança', layers: ['data'] };

        const unknown: Response = await request('POST', `/platform/accounts/${crypto.randomUUID()}/access`, input, adminToken);
        const platform: Response = await request('POST', `/platform/accounts/${platformId}/access`, input, adminToken);

        expect(unknown.status).toBe(404);
        expect(((await unknown.json()) as ProblemBody).type).toBe('platform.account_not_found');
        expect(platform.status).toBe(404);
        expect(await viewedCount()).toBe(before);
    });

    it('quem não é da company de sistema leva 403 nas rotas do admin', async () => {
        const list: Response = await request('GET', '/platform/accounts', undefined, customerToken);
        const open: Response = await request(
            'POST',
            `/platform/accounts/${customerCompanyId}/access`,
            { reason: 'Verificar cobrança', layers: ['summary'] },
            customerToken
        );

        expect(list.status).toBe(403);
        expect(open.status).toBe(403);
    });

    it('uma conta não vê os acessos de outra', async () => {
        const other = (await (
            await request('POST', '/auth/google', {
                idToken: GOOGLE.register({ subject: 'g-outro', email: `outro-${crypto.randomUUID()}@example.test`, name: 'Outro' })
            })
        ).json()) as LoginBody;

        const seen = (await (await request('GET', '/account/support-access', undefined, other.accessToken)).json()) as SupportAccessBody;

        expect(seen.items).toEqual([]);
    });

    it('a receita estimada soma o que cada assinatura paga no ciclo atual: conta cheia, no desconto e depois da régua', async () => {
        const ladder: string = JSON.stringify([{ percent: 50, fromCycle: 1, toCycle: 3 }]);
        const productId: string = (await pg.query<{ id: string }>(`SELECT id FROM "GlobalProducts" WHERE key = 'premium'`)).rows[0]
            ?.id as string;
        const accounts: { rules: string; cycle: number }[] = [
            { rules: '[]', cycle: 4 },
            { rules: ladder, cycle: 2 },
            { rules: ladder, cycle: 4 }
        ];
        for (const [index, account] of accounts.entries()) {
            const email: string = `receita-${String(index)}-${crypto.randomUUID()}@example.test`;
            await request('POST', '/auth/google', {
                idToken: GOOGLE.register({ subject: `g-receita-${String(index)}`, email, name: 'Receita' })
            });
            const companyId: string = (await pg.query<{ companyId: string }>(`SELECT "companyId" FROM "Users" WHERE email = $1`, [email]))
                .rows[0]?.companyId as string;
            const subscriptionId: string = crypto.randomUUID();
            await pg.query(
                `INSERT INTO "BillingSubscriptions" (id, "companyId", engine, status, "planId", "paymentMethod", "discountRules")
                 VALUES ($1, $2, 'fake', 'active', 'plan', 'card', $3::jsonb)`,
                [subscriptionId, companyId, account.rules]
            );
            await pg.query(
                `INSERT INTO "BillingPriceQuotes" (id, "companyId", "subscriptionId", "productRef", cycle, "amountCents", description)
                 VALUES ($1, $2, $3, 'vera_premium', $4, 2000, 'Vera Premium')`,
                [crypto.randomUUID(), companyId, subscriptionId, account.cycle]
            );
            await pg.query(
                `INSERT INTO "CompanyProducts" (id, "companyId", "productId", "priceCents", "startsAt", source, "subscriptionId")
                 VALUES ($1, $2, $3, 2000, now(), 'subscription', $4)`,
                [crypto.randomUUID(), companyId, productId, subscriptionId]
            );
        }

        const overview = (await (await request('GET', '/platform/overview', undefined, adminToken)).json()) as {
            revenue: { estimatedMonthlyCents: number };
        };

        expect(overview.revenue.estimatedMonthlyCents).toBe(2000 + 1000 + 2000);
    });

    it('admin devolve bank_connection para contas e transações pluggy e bank_connection', async () => {
        const legacyAccountId: string = crypto.randomUUID();
        const malvoAccountId: string = crypto.randomUUID();
        const fileAccountId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "currency", "provider", "externalId", "createdAt")
             VALUES ($1, $4, 'checking', 'Legado', 'BRL', 'pluggy', 'pluggy:acc-1', '2026-09-01T00:00:00Z'),
                    ($2, $4, 'checking', 'Malvo', 'BRL', 'malvo', 'malvo:acc-1', '2026-09-02T00:00:00Z'),
                    ($3, $4, 'checking', 'Arquivo', 'BRL', NULL, NULL, '2026-09-03T00:00:00Z')`,
            [legacyAccountId, malvoAccountId, fileAccountId, customerCompanyId]
        );
        await pg.query(
            `INSERT INTO "Transactions"
               ("id", "companyId", "accountId", "source", "externalId", "date", "amountMinor", "currency",
                "description", "normalizedDescription", "categorySource")
             VALUES ($1, $4, $5, 'pluggy', 'pluggy:t1', '2026-09-10', -1000, 'BRL', 'Compra A', 'COMPRA A', 'none'),
                    ($2, $4, $6, 'bank_connection', 'malvo:t2', '2026-09-11', -2000, 'BRL', 'Compra B', 'COMPRA B', 'none'),
                    ($3, $4, $7, 'ofx', 'ofx:t3', '2026-09-12', -3000, 'BRL', 'Compra C', 'COMPRA C', 'none')`,
            [
                crypto.randomUUID(),
                crypto.randomUUID(),
                crypto.randomUUID(),
                customerCompanyId,
                legacyAccountId,
                malvoAccountId,
                fileAccountId
            ]
        );

        const response: Response = await request(
            'POST',
            `/platform/accounts/${customerCompanyId}/access`,
            { reason: 'Conferir origem das transações', layers: ['data'] },
            adminToken
        );
        const body = (await response.json()) as AccessBody;
        const parsed = accountDataSchema.shape.transactions.parse(body.data?.['transactions']);

        expect(response.status).toBe(200);
        expect(parsed.accounts.map((account) => [account.name, account.source])).toEqual([
            ['Legado', 'bank_connection'],
            ['Malvo', 'bank_connection'],
            ['Arquivo', 'file']
        ]);
        expect(parsed.transactions.map((transaction) => [transaction.description, transaction.source])).toEqual([
            ['Compra A', 'bank_connection'],
            ['Compra B', 'bank_connection'],
            ['Compra C', 'ofx']
        ]);
    });
});
