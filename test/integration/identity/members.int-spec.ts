import { AddressInfo, Server } from 'node:net';
import { INestApplication, Injectable, Module } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import { AppModule } from '../../../src/app.module';
import { AppContext } from '../../../src/core/context/app-context.port';
import { EnqueueMailRequest } from '../../../src/core/mail/mailer.port';
import { QueuePublisherPort } from '../../../src/core/queue/queue.types';
import { MESSAGE_TYPES } from '../../../src/shared/constants/queues.constants';
import { InvalidFacebookTokenError, InvalidGoogleTokenError } from '../../../src/modules/identity/domain/identity.errors';
import { LoginProvider, SocialIdentity } from '../../../src/modules/identity/domain/identity.types';
import { SocialIdentityVerifierPort } from '../../../src/modules/identity/ports/social-identity-verifier.port';
import { FacebookIdentityVerifier } from '../../../src/modules/identity/services/facebook-identity.verifier';
import { GoogleIdentityVerifier } from '../../../src/modules/identity/services/google-identity.verifier';
import { MembersCleanupApplication } from '../../../src/modules/identity/application/members-cleanup.application';
import { MemberDeparturePort } from '../../../src/modules/identity/services/member-departure.port';
import {
    OnboardingArea,
    OnboardingAreaSummary,
    OnboardingAreaSummaryPort
} from '../../../src/modules/onboarding/services/onboarding-area-summary.port';
import { createIsolatedDatabase, IsolatedDatabase } from '../support/isolated-database';
import { CapturingPublisher, isolateRedisForWorker } from '../support/queue';

class FakeVerifier extends SocialIdentityVerifierPort {
    public readonly enabled: boolean = true;
    private readonly known: Map<string, SocialIdentity> = new Map<string, SocialIdentity>();

    public constructor(public readonly provider: LoginProvider) {
        super();
    }

    public register(identity: Partial<SocialIdentity> & { subject: string }): string {
        const credential: string = `fake-${this.provider}-credential-${crypto.randomUUID()}`;
        this.known.set(credential, {
            provider: this.provider,
            email: null,
            emailVerified: this.provider === 'google',
            name: null,
            ...identity
        });
        return credential;
    }

    public verify(credential: string): Promise<SocialIdentity> {
        const identity: SocialIdentity | undefined = this.known.get(credential);
        if (identity) {
            return Promise.resolve(identity);
        }
        return Promise.reject(this.provider === 'google' ? new InvalidGoogleTokenError() : new InvalidFacebookTokenError());
    }
}

@Injectable()
class RecordingDeparture extends MemberDeparturePort {
    public readonly area: string = 'recording';
    public readonly removed: string[] = [];

    public onMemberRemoved(userId: string): Promise<void> {
        this.removed.push(userId);
        return Promise.resolve();
    }
}

@Injectable()
class ScriptedAssetsSummary extends OnboardingAreaSummaryPort {
    public readonly area: OnboardingArea = 'assets';
    public readonly withData: Set<string> = new Set<string>();

    public summarize(companyId: string): Promise<OnboardingAreaSummary> {
        return Promise.resolve({ items: this.withData.has(companyId) ? 1 : 0, amountCents: null, currency: null });
    }
}

const departure: RecordingDeparture = new RecordingDeparture();
const assets: ScriptedAssetsSummary = new ScriptedAssetsSummary();

@Module({
    providers: [
        { provide: 'TEST_DEPARTURE', useValue: departure },
        { provide: 'TEST_ASSETS', useValue: assets }
    ]
})
class ScriptedPortsModule {}

interface LoginBody {
    readonly accessToken: string;
    readonly isNewAccount: boolean;
    readonly joinedAccount: boolean;
    readonly user: { id: string; email: string; role: string; companyId: string };
}

interface Person {
    readonly token: string;
    readonly userId: string;
    readonly companyId: string;
    readonly email: string;
}

interface ProblemBody {
    readonly type: string;
}

interface MembersBody {
    readonly members: { userId: string; email: string | null; role: string; isYou: boolean }[];
    readonly invites: { id: string; email: string | null; role: string }[];
}

interface InviteBody {
    readonly invite: { id: string; email: string; role: string };
}

const EMAIL_DOMAIN: string = 'example.test';

describe('identity members and invites', () => {
    let app: INestApplication;
    let origin: string;
    let isolated: IsolatedDatabase;
    let pg: Client;
    const google: FakeVerifier = new FakeVerifier('google');
    const facebook: FakeVerifier = new FakeVerifier('facebook');
    const publisher: CapturingPublisher = new CapturingPublisher();

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('members');
        process.env['DATABASE_URL'] = isolated.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule, ScriptedPortsModule] })
            .overrideProvider(GoogleIdentityVerifier)
            .useValue(google)
            .overrideProvider(FacebookIdentityVerifier)
            .useValue(facebook)
            .overrideProvider(QueuePublisherPort)
            .useValue(publisher)
            .compile();
        app = testing.createNestApplication();
        app.use(cookieParser());
        await app.init();
        await app.listen(0);
        const address: AddressInfo = (app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
    });

    afterAll(async () => {
        await pg.end();
        await app.close();
        await isolated.drop();
    });

    beforeEach(async () => {
        publisher.published.length = 0;
        departure.removed.length = 0;
        await pg.query('DELETE FROM "Throttles"');
    });

    function emailOf(label: string): string {
        return `${label}-${crypto.randomUUID()}@${EMAIL_DOMAIN}`;
    }

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- o corpo da resposta não tem schema: quem chama declara o formato que espera
    async function call<T>(token: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
        const headers: Record<string, string> = { 'content-type': 'application/json' };
        if (token) {
            headers['authorization'] = `Bearer ${token}`;
        }
        const response: Response = await fetch(`${origin}${path}`, {
            method,
            headers,
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const text: string = await response.text();
        return { status: response.status, body: (text.length > 0 ? JSON.parse(text) : null) as T };
    }

    async function loginWith(credential: string, inviteToken?: string): Promise<{ status: number; body: LoginBody & ProblemBody }> {
        return call<LoginBody & ProblemBody>(null, 'POST', '/auth/google', { idToken: credential, inviteToken });
    }

    async function signUp(label: string): Promise<Person & { subject: string }> {
        const email: string = emailOf(label);
        const subject: string = `subject-${crypto.randomUUID()}`;
        const response = await loginWith(google.register({ subject, email, name: `Pessoa ${label}` }));
        return { token: response.body.accessToken, userId: response.body.user.id, companyId: response.body.user.companyId, email, subject };
    }

    function mailsTo(email: string, template: string): EnqueueMailRequest[] {
        return publisher
            .ofType(MESSAGE_TYPES.emailSendRequested)
            .map((message): EnqueueMailRequest => message.payload as EnqueueMailRequest)
            .filter((mail: EnqueueMailRequest) => mail.to.email === email && mail.template === template);
    }

    function tokenOf(mail: EnqueueMailRequest | undefined): string {
        return (mail?.props['link'] ?? '').split('/convite/')[1] ?? '';
    }

    async function invite(
        owner: Person,
        email: string,
        role: string
    ): Promise<{ status: number; body: InviteBody & ProblemBody; token: string }> {
        const response = await call<InviteBody & ProblemBody>(owner.token, 'POST', '/members/invites', { email, role });
        return { ...response, token: tokenOf(mailsTo(email, 'member-invited').at(-1)) };
    }

    async function joinAs(owner: Person, role: string, label: string): Promise<Person> {
        const email: string = emailOf(label);
        const sent = await invite(owner, email, role);
        const credential: string = google.register({ subject: `subject-${crypto.randomUUID()}`, email, name: `Pessoa ${label}` });
        const response = await loginWith(credential, sent.token);
        return { token: response.body.accessToken, userId: response.body.user.id, companyId: response.body.user.companyId, email };
    }

    async function count(table: string): Promise<number> {
        const result = await pg.query<{ total: string }>(`SELECT count(*) AS total FROM "${table}"`);
        return Number(result.rows[0]?.total);
    }

    it('o Dono convida, o convite aparece na lista e o e-mail sai com o link', async () => {
        const owner = await signUp('owner');
        const email: string = emailOf('convidada');

        const sent = await invite(owner, email, 'editor');
        const list = await call<MembersBody>(owner.token, 'GET', '/members');

        expect(sent.status).toBe(201);
        expect(sent.token.length).toBeGreaterThan(20);
        expect(mailsTo(email, 'member-invited')[0]?.props['link']).toMatch(/\/convite\/.+/);
        expect(list.body.invites.map((item) => item.email)).toEqual([email]);
        const stored = await pg.query<{ tokenHash: string }>('SELECT "tokenHash" FROM "AccountInvites" WHERE id = $1', [
            sent.body.invite.id
        ]);
        expect(stored.rows[0]?.tokenHash).not.toContain(sent.token);
    });

    it('a consulta pública mostra o e-mail mascarado e nunca o inteiro', async () => {
        const owner = await signUp('owner');
        const email: string = emailOf('mascarada');
        const sent = await invite(owner, email, 'viewer');

        const response = await call<{ emailMasked: string; role: string; accountName: string }>(null, 'GET', `/invites/${sent.token}`);

        expect(response.status).toBe(200);
        expect(response.body.emailMasked).toBe(`${email.slice(0, 1)}***@${EMAIL_DOMAIN}`);
        expect(response.body.role).toBe('viewer');
        expect(JSON.stringify(response.body)).not.toContain(email);
        expect((await call<ProblemBody>(null, 'GET', '/invites/token-inexistente-aaaaaaaaaaaaaaaa')).status).toBe(410);
    });

    it('o login com o mesmo e-mail e o token entra na conta do Dono, com o papel do convite e sem criar company', async () => {
        const owner = await signUp('owner');
        const email: string = emailOf('nova');
        const sent = await invite(owner, email, 'editor');
        const companies: number = await count('Companies');

        const response = await loginWith(google.register({ subject: `s-${crypto.randomUUID()}`, email, name: 'Pessoa Nova' }), sent.token);

        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
            isNewAccount: false,
            joinedAccount: true,
            user: { role: 'editor', companyId: owner.companyId }
        });
        expect(await count('Companies')).toBe(companies);
        const list = await call<MembersBody>(owner.token, 'GET', '/members');
        expect(list.body.members).toHaveLength(2);
        expect(list.body.invites).toEqual([]);
    });

    it('e-mail diferente e Facebook sem e-mail verificado dão 409 e nada muda', async () => {
        const owner = await signUp('owner');
        const sent = await invite(owner, emailOf('alvo'), 'editor');
        const users: number = await count('Users');

        const other = await loginWith(
            google.register({ subject: `s-${crypto.randomUUID()}`, email: emailOf('outra'), name: 'Outra' }),
            sent.token
        );
        const noEmail = await call<ProblemBody>(null, 'POST', '/auth/facebook', {
            accessToken: facebook.register({ subject: `f-${crypto.randomUUID()}` }),
            inviteToken: sent.token
        });

        expect(other.status).toBe(409);
        expect(other.body.type).toBe('invites.email_mismatch');
        expect(noEmail.status).toBe(409);
        expect(noEmail.body.type).toBe('invites.email_mismatch');
        expect(await count('Users')).toBe(users);
    });

    it('token expirado dá 410; o mesmo token de novo dá 410 para outra identidade e 200 para a mesma pessoa', async () => {
        const owner = await signUp('owner');
        const expiredFor: string = emailOf('expirada');
        const expired = await invite(owner, expiredFor, 'viewer');
        await pg.query(`UPDATE "AccountInvites" SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`, [expired.body.invite.id]);
        const email: string = emailOf('uma-vez');
        const sent = await invite(owner, email, 'viewer');
        const subject: string = `s-${crypto.randomUUID()}`;
        const credential: string = google.register({ subject, email, name: 'Uma Vez' });

        const late = await loginWith(
            google.register({ subject: `s-${crypto.randomUUID()}`, email: expiredFor, name: 'Tarde' }),
            expired.token
        );
        const first = await loginWith(credential, sent.token);
        const again = await loginWith(credential, sent.token);
        const stranger = await loginWith(google.register({ subject: `s-${crypto.randomUUID()}`, email, name: 'Outra' }), sent.token);

        expect(late.status).toBe(410);
        expect(first.status).toBe(200);
        expect(again.status).toBe(200);
        expect(again.body.user.id).toBe(first.body.user.id);
        expect(stranger.status).toBe(410);
    });

    it('dois aceites simultâneos do mesmo convite criam um usuário só', async () => {
        const owner = await signUp('owner');
        const email: string = emailOf('corrida');
        const sent = await invite(owner, email, 'editor');
        const credential: string = google.register({ subject: `s-${crypto.randomUUID()}`, email, name: 'Corrida' });

        const [a, b] = await Promise.all([loginWith(credential, sent.token), loginWith(credential, sent.token)]);

        expect([a.status, b.status]).toEqual([200, 200]);
        const rows = await pg.query('SELECT id FROM "Users" WHERE email = $1', [email]);
        expect(rows.rowCount).toBe(1);
    });

    it('quem tem conta própria vazia entra mesmo após abrir telas com padrões, e a company antiga some com o onboarding', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('vazia');
        await call(visitor.token, 'GET', '/onboarding');
        await call(visitor.token, 'GET', '/spending/summary');
        await call(visitor.token, 'GET', '/portfolio');
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(google.register({ subject: visitor.subject, email: visitor.email, name: 'Vazia' }), sent.token);

        expect(response.status).toBe(200);
        expect(response.body.user.companyId).toBe(owner.companyId);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "OnboardingStates" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "AccountDeletionLog"')).rowCount).toBeGreaterThan(0);
    });

    it('quem tem um ativo na conta própria recebe 409 members.account_not_empty e nada muda', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('com-ativo');
        assets.withData.add(visitor.companyId);
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(
            google.register({ subject: visitor.subject, email: visitor.email, name: 'Com Ativo' }),
            sent.token
        );

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect(
            (await pg.query<{ acceptedAt: Date | null }>('SELECT "acceptedAt" FROM "AccountInvites" WHERE id = $1', [sent.body.invite.id]))
                .rows[0]?.acceptedAt
        ).toBeNull();
        assets.withData.delete(visitor.companyId);
    });

    async function seedFinancialAccount(companyId: string, kind: string = 'checking', name: string = 'Conta'): Promise<string> {
        const accountId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "FinancialAccounts" ("id", "companyId", "kind", "name", "currency")
             VALUES ($1, $2, $3, $4, 'BRL')`,
            [accountId, companyId, kind, name]
        );
        return accountId;
    }

    async function seedTransaction(companyId: string, accountId: string, source: string, isSample: boolean = false): Promise<string> {
        const txId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "Transactions"
               ("id", "companyId", "accountId", "source", "externalId", "date", "amountMinor", "currency",
                "description", "normalizedDescription", "categorySource", "isSample")
             VALUES ($1, $2, $3, $4, $5, '2026-10-10', -4500, 'BRL', 'Compra', 'COMPRA', 'none', $6)`,
            [txId, companyId, accountId, source, `${source}:${txId}`, isSample]
        );
        return txId;
    }

    async function seedBankConnection(
        companyId: string,
        provider: string,
        status: string,
        options: { readonly lastSuccessAt?: Date | null; readonly deletedAt?: Date | null } = {}
    ): Promise<string> {
        const connId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "BankConnections"
               ("id", "companyId", "provider", "externalItemId", "connectorName", "status", "lastSuccessAt", "deletedAt")
             VALUES ($1, $2, $3, $4, 'Nubank', $5, $6, $7)`,
            [connId, companyId, provider, `item-${connId}`, status, options.lastSuccessAt ?? null, options.deletedAt ?? null]
        );
        return connId;
    }

    it('convite recusado com 409 e dados preservados para conexão antiga com gastos, mesmo desconectada ou com resumo banks zerado', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('pluggy-gastos');
        const accountId: string = await seedFinancialAccount(visitor.companyId);
        await seedBankConnection(visitor.companyId, 'pluggy', 'active');
        await seedTransaction(visitor.companyId, accountId, 'pluggy');
        const summary = await call<{ banks: { items: number; breakdown: { connections: number; imports: number } } | null }>(
            visitor.token,
            'GET',
            '/onboarding/summary'
        );
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(
            google.register({ subject: visitor.subject, email: visitor.email, name: 'Pluggy Gastos' }),
            sent.token
        );

        expect(summary.body.banks).toEqual({ items: 0, amountCents: null, currency: null, breakdown: { connections: 0, imports: 0 } });
        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "BankConnections" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);

        const disconnected = await signUp('pluggy-desconectada-com-gastos');
        const disconnectedAcc: string = await seedFinancialAccount(disconnected.companyId);
        await seedBankConnection(disconnected.companyId, 'pluggy', 'disconnected', { deletedAt: new Date() });
        await seedTransaction(disconnected.companyId, disconnectedAcc, 'pluggy');
        const sentDisconnected = await invite(owner, disconnected.email, 'editor');

        const disconnectedReply = await loginWith(
            google.register({ subject: disconnected.subject, email: disconnected.email, name: 'Pluggy Desconectada' }),
            sentDisconnected.token
        );

        expect(disconnectedReply.status).toBe(409);
        expect(disconnectedReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [disconnected.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [disconnected.companyId])).rowCount).toBe(1);
    });

    async function seedAsset(symbol: string): Promise<string> {
        const assetId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "Assets"
               ("id", "market", "externalId", "symbol", "name", "kind", "typeGroup", "currency", "quotesProvider", "quantityDecimals")
             VALUES ($1, 'B3', $2, $3, $4, 'stock', 'equities', 'BRL', 'brapi', 0)`,
            [assetId, `${symbol}-${assetId}`, symbol, `Ativo ${symbol}`]
        );
        return assetId;
    }

    async function seedInvestmentImport(
        companyId: string,
        status: 'completed' | 'undone' = 'completed',
        deletedAt: Date | null = null
    ): Promise<string> {
        const importId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "InvestmentImports"
               ("id", "companyId", "source", "fileSha256", "fileName", "status", "deletedAt")
             VALUES ($1, $2, 'b3', $3, 'negociacoes.xlsx', $4, $5)`,
            [importId, companyId, `sha-${importId}`, status, deletedAt]
        );
        return importId;
    }

    async function seedInvestmentOperation(companyId: string, importId: string, assetId: string, kind: 'buy' | 'sell'): Promise<string> {
        const opId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "InvestmentOperations"
               ("id", "companyId", "importId", "assetId", "kind", "tradeDate", "quantity", "unitPrice", "grossMinor", "currency", "fingerprint")
             VALUES ($1, $2, $3, $4, $5, '2026-10-10', 10, 25, 25000, 'BRL', $6)`,
            [opId, companyId, importId, assetId, kind, `fp-${opId}`]
        );
        return opId;
    }

    async function seedBillingSubscription(
        companyId: string,
        status: 'pending' | 'active' | 'failed' | 'canceled',
        paidThrough: Date | null = null
    ): Promise<string> {
        const subId: string = crypto.randomUUID();
        await pg.query(
            `INSERT INTO "BillingSubscriptions"
               ("id", "companyId", "engine", "status", "planId", "paymentMethod", "paidThrough", "firstPaidAt")
             VALUES ($1, $2, 'fake', $3, 'fake-premium-monthly', 'card', $4, $5)`,
            [subId, companyId, status, paidThrough, paidThrough === null ? null : new Date('2026-10-01T00:00:00Z')]
        );
        return subId;
    }

    it('convite aceito com 200 quando há só conexão antiga da Pluggy sem gastos', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('pluggy-sem-gastos');
        await seedBankConnection(visitor.companyId, 'pluggy', 'paused');
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(
            google.register({ subject: visitor.subject, email: visitor.email, name: 'Pluggy Sem Gastos' }),
            sent.token
        );

        expect(response.status).toBe(200);
        expect(response.body.user.companyId).toBe(owner.companyId);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(0);
        expect((await pg.query('SELECT id FROM "BankConnections" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(0);
    });

    it('convite recusado com 409 quando há apenas operações em InvestmentOperations, sem posição nem importação ativa', async () => {
        const owner = await signUp('owner');
        const opsOnly = await signUp('so-operacoes');
        const assetId: string = await seedAsset('PETR4');
        const archivedImportId: string = await seedInvestmentImport(opsOnly.companyId, 'undone', new Date());
        await seedInvestmentOperation(opsOnly.companyId, archivedImportId, assetId, 'buy');
        await seedInvestmentOperation(opsOnly.companyId, archivedImportId, assetId, 'sell');
        const summary = await call<{ assets: { items: number } | null }>(opsOnly.token, 'GET', '/onboarding/summary');
        const sent = await invite(owner, opsOnly.email, 'editor');

        const reply = await loginWith(
            google.register({ subject: opsOnly.subject, email: opsOnly.email, name: 'So Operacoes' }),
            sent.token
        );

        expect(summary.body.assets?.items).toBe(0);
        expect((await pg.query('SELECT id FROM "Positions" WHERE "companyId" = $1', [opsOnly.companyId])).rowCount).toBe(0);
        expect(
            (await pg.query('SELECT id FROM "InvestmentImports" WHERE "companyId" = $1 AND "deletedAt" IS NULL', [opsOnly.companyId]))
                .rowCount
        ).toBe(0);
        expect(reply.status).toBe(409);
        expect(reply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [opsOnly.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "InvestmentOperations" WHERE "companyId" = $1', [opsOnly.companyId])).rowCount).toBe(2);
    });

    it('convite recusado com 409 para posição zerada, importação concluída ou preço manual isolados, e aceito se importação foi desfeita', async () => {
        const owner = await signUp('owner');
        const assetId: string = await seedAsset('VALE3');

        const zeroed = await signUp('posicao-zerada');
        await pg.query(
            `INSERT INTO "Positions" ("id", "companyId", "assetId", "quantity", "averagePrice", "isSample")
             VALUES ($1, $2, $3, 0, 25, false)`,
            [crypto.randomUUID(), zeroed.companyId, assetId]
        );
        const summary = await call<{ assets: { items: number } | null }>(zeroed.token, 'GET', '/onboarding/summary');
        const sentZeroed = await invite(owner, zeroed.email, 'editor');
        const zeroedReply = await loginWith(
            google.register({ subject: zeroed.subject, email: zeroed.email, name: 'Zerada' }),
            sentZeroed.token
        );
        expect(summary.body.assets?.items).toBe(0);
        expect(zeroedReply.status).toBe(409);
        expect(zeroedReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Positions" WHERE "companyId" = $1', [zeroed.companyId])).rowCount).toBe(1);

        const imported = await signUp('import-concluido');
        await seedInvestmentImport(imported.companyId, 'completed');
        const sentImported = await invite(owner, imported.email, 'editor');
        const importedReply = await loginWith(
            google.register({ subject: imported.subject, email: imported.email, name: 'Importado' }),
            sentImported.token
        );
        expect(importedReply.status).toBe(409);
        expect(importedReply.body.type).toBe('members.account_not_empty');

        const priced = await signUp('preco-manual');
        await pg.query(
            `INSERT INTO "ManualPrices" ("id", "companyId", "assetId", "price", "currency", "priceDate")
             VALUES ($1, $2, $3, 42.5, 'BRL', '2026-10-10')`,
            [crypto.randomUUID(), priced.companyId, assetId]
        );
        const sentPriced = await invite(owner, priced.email, 'editor');
        const pricedReply = await loginWith(
            google.register({ subject: priced.subject, email: priced.email, name: 'Preco' }),
            sentPriced.token
        );
        expect(pricedReply.status).toBe(409);
        expect(pricedReply.body.type).toBe('members.account_not_empty');

        const undone = await signUp('import-desfeito');
        await seedInvestmentImport(undone.companyId, 'undone');
        const sentUndone = await invite(owner, undone.email, 'editor');
        const undoneReply = await loginWith(
            google.register({ subject: undone.subject, email: undone.email, name: 'Desfeito' }),
            sentUndone.token
        );
        expect(undoneReply.status).toBe(200);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [undone.companyId])).rowCount).toBe(0);
    });

    it('convite recusado com 409 e patrimônio preservado quando há item em NetWorthItems', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('patrimonio');
        const created = await call(visitor.token, 'POST', '/net-worth/items', { kind: 'real_estate', valueMinor: 50_000_000 });
        expect(created.status).toBe(201);
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(
            google.register({ subject: visitor.subject, email: visitor.email, name: 'Patrimonio' }),
            sent.token
        );

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "NetWorthItems" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);
    });

    it('convite recusado com 409 quando há objetivo real definido em Goals', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('objetivo');
        const created = await call(visitor.token, 'POST', '/goals', {
            kind: 'travel',
            name: 'Viagem',
            targetMinor: 1_000_000,
            targetDate: '2028-06-15',
            holdings: []
        });
        expect(created.status).toBe(201);
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(google.register({ subject: visitor.subject, email: visitor.email, name: 'Objetivo' }), sent.token);

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "Goals" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);
    });

    it('convite recusado com 409 quando há provento registrado em PortfolioIncomeLedger sem posição aberta', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('provento');
        const assetId: string = await seedAsset('ITUB4');
        await pg.query(
            `INSERT INTO "PortfolioIncomeLedger"
               ("id", "companyId", "eventId", "assetId", "quantityAtExDate", "amountMinor", "currency", "paymentDate")
             VALUES ($1, $2, $3, $4, 100, 5000, 'BRL', '2026-10-15')`,
            [crypto.randomUUID(), visitor.companyId, crypto.randomUUID(), assetId]
        );
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(google.register({ subject: visitor.subject, email: visitor.email, name: 'Provento' }), sent.token);

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "PortfolioIncomeLedger" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);
    });

    it('convite recusado com 409 para assinatura viva, vencida além da carência ou cancelada no período pago, e aceito quando encerrada de vez ou falhou', async () => {
        const owner = await signUp('owner');
        const active = await signUp('sub-ativa');
        await seedBillingSubscription(active.companyId, 'active', new Date(Date.now() + 864_000_000));
        const sentActive = await invite(owner, active.email, 'editor');
        const activeReply = await loginWith(
            google.register({ subject: active.subject, email: active.email, name: 'Ativa' }),
            sentActive.token
        );
        expect(activeReply.status).toBe(409);
        expect(activeReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "BillingSubscriptions" WHERE "companyId" = $1', [active.companyId])).rowCount).toBe(1);

        const pastGrace = await signUp('sub-vencida-alem-carencia');
        const pastGraceSubId: string = await seedBillingSubscription(pastGrace.companyId, 'active', new Date(Date.now() - 432_000_000));
        await pg.query(
            `INSERT INTO "BillingInvoices"
               ("id", "companyId", "subscriptionId", "engine", "engineInvoiceId", "status", "totalCents", "method", "dueDate", "overdueAt")
             VALUES ($1, $2, $3, 'fake', $4, 'overdue', 1490, 'pix', now() - interval '5 days', now() - interval '4 days')`,
            [crypto.randomUUID(), pastGrace.companyId, pastGraceSubId, `late-${pastGraceSubId}`]
        );
        await pg.query(
            `INSERT INTO "CompanyBillingStandings" ("id", "companyId", "status", "reason", "startsAt", "endsAt")
             VALUES ($1, $2, 'expired', 'grace_expired', now() - interval '1 day', NULL)`,
            [crypto.randomUUID(), pastGrace.companyId]
        );
        const mePastGrace = await call<{ plan: string; subscription: { status: string } | null }>(pastGrace.token, 'GET', '/billing/me');
        expect(mePastGrace.status).toBe(200);
        expect(mePastGrace.body.subscription?.status).toBe('expired');
        const sentPastGrace = await invite(owner, pastGrace.email, 'editor');
        const pastGraceReply = await loginWith(
            google.register({ subject: pastGrace.subject, email: pastGrace.email, name: 'Vencida' }),
            sentPastGrace.token
        );
        expect(pastGraceReply.status).toBe(409);
        expect(pastGraceReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [pastGrace.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT status FROM "BillingSubscriptions" WHERE id = $1', [pastGraceSubId])).rows[0]).toEqual({
            status: 'active'
        });

        const canceledLive = await signUp('sub-cancelada-viva');
        await seedBillingSubscription(canceledLive.companyId, 'canceled', new Date(Date.now() + 864_000_000));
        const sentCanceledLive = await invite(owner, canceledLive.email, 'editor');
        const canceledLiveReply = await loginWith(
            google.register({ subject: canceledLive.subject, email: canceledLive.email, name: 'Cancelada Viva' }),
            sentCanceledLive.token
        );
        expect(canceledLiveReply.status).toBe(409);
        expect(canceledLiveReply.body.type).toBe('members.account_not_empty');

        const ended = await signUp('sub-encerrada');
        await seedBillingSubscription(ended.companyId, 'canceled', new Date(Date.now() - 86_400_000));
        await pg.query(
            `INSERT INTO "CompanyBillingStandings" ("id", "companyId", "status", "reason", "startsAt", "endsAt")
             VALUES ($1, $2, 'expired', 'canceled_period_ended', now() - interval '1 day', NULL)`,
            [crypto.randomUUID(), ended.companyId]
        );
        const sentEnded = await invite(owner, ended.email, 'editor');
        const endedReply = await loginWith(
            google.register({ subject: ended.subject, email: ended.email, name: 'Encerrada' }),
            sentEnded.token
        );
        expect(endedReply.status).toBe(200);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [ended.companyId])).rowCount).toBe(0);

        const failed = await signUp('sub-falha');
        await seedBillingSubscription(failed.companyId, 'failed');
        const sentFailed = await invite(owner, failed.email, 'editor');
        const failedReply = await loginWith(
            google.register({ subject: failed.subject, email: failed.email, name: 'Falha' }),
            sentFailed.token
        );
        expect(failedReply.status).toBe(200);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [failed.companyId])).rowCount).toBe(0);
    });

    it('convite recusado com 409 para conexão nova em renovação com histórico e para conexão nova vencida', async () => {
        const owner = await signUp('owner');
        const renewing = await signUp('malvo-renovando');
        const accountId: string = await seedFinancialAccount(renewing.companyId);
        const connId: string = await seedBankConnection(renewing.companyId, 'malvo', 'awaiting_authorization', {
            lastSuccessAt: new Date(Date.now() - 86_400_000)
        });
        await pg.query(
            `INSERT INTO "BankConnectionAccounts" ("id", "companyId", "connectionId", "accountId", "externalAccountId")
             VALUES (gen_random_uuid(), $1, $2, $3, 'ext-acc-1')`,
            [renewing.companyId, connId, accountId]
        );
        await seedTransaction(renewing.companyId, accountId, 'bank_connection');
        const sentRenewing = await invite(owner, renewing.email, 'editor');

        const renewingReply = await loginWith(
            google.register({ subject: renewing.subject, email: renewing.email, name: 'Renovando' }),
            sentRenewing.token
        );

        expect(renewingReply.status).toBe(409);
        expect(renewingReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [renewing.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [renewing.companyId])).rowCount).toBe(1);

        const expired = await signUp('malvo-vencida');
        await seedBankConnection(expired.companyId, 'malvo', 'expired', {
            lastSuccessAt: new Date(Date.now() - 86_400_000)
        });
        const sentExpired = await invite(owner, expired.email, 'editor');

        const expiredReply = await loginWith(
            google.register({ subject: expired.subject, email: expired.email, name: 'Vencida' }),
            sentExpired.token
        );

        expect(expiredReply.status).toBe(409);
        expect(expiredReply.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [expired.companyId])).rowCount).toBe(1);
    });

    it('convite recusado com 409 quando há lançamento manual sem importação nem conexão', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('manual');
        const accountId: string = await seedFinancialAccount(visitor.companyId, 'cash', 'Carteira');
        await seedTransaction(visitor.companyId, accountId, 'manual');
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(google.register({ subject: visitor.subject, email: visitor.email, name: 'Manual' }), sent.token);

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('members.account_not_empty');
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(1);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(1);
    });

    it('convite continua apagando a company que só tem dados de exemplo', async () => {
        const owner = await signUp('owner');
        const visitor = await signUp('so-exemplo');
        expect((await call(visitor.token, 'POST', '/onboarding/sample')).status).toBe(200);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBeGreaterThan(0);
        const sent = await invite(owner, visitor.email, 'editor');

        const response = await loginWith(google.register({ subject: visitor.subject, email: visitor.email, name: 'Exemplo' }), sent.token);

        expect(response.status).toBe(200);
        expect(response.body.user.companyId).toBe(owner.companyId);
        expect((await pg.query('SELECT id FROM "Companies" WHERE id = $1', [visitor.companyId])).rowCount).toBe(0);
        expect((await pg.query('SELECT id FROM "Transactions" WHERE "companyId" = $1', [visitor.companyId])).rowCount).toBe(0);
    });

    it('troca o papel, e rebaixar o único Dono dá 409', async () => {
        const owner = await signUp('owner');
        const editor = await joinAs(owner, 'editor', 'editor');

        const changed = await call<{ member: { role: string } }>(owner.token, 'PATCH', `/members/${editor.userId}`, { role: 'viewer' });
        const demoteSelf = await call<ProblemBody>(owner.token, 'PATCH', `/members/${owner.userId}`, { role: 'editor' });
        await call(owner.token, 'PATCH', `/members/${editor.userId}`, { role: 'owner' });
        const demoteWithTwo = await call(owner.token, 'PATCH', `/members/${owner.userId}`, { role: 'editor' });

        expect(changed.body.member.role).toBe('viewer');
        expect(demoteSelf.status).toBe(409);
        expect(demoteSelf.body.type).toBe('members.last_owner');
        expect(demoteWithTwo.status).toBe(200);
    });

    it('remover um Editor corta as sessões, avisa por e-mail, chama as portas e libera o e-mail para um novo convite', async () => {
        const owner = await signUp('owner');
        const editor = await joinAs(owner, 'editor', 'removido');

        const removal = await call(owner.token, 'DELETE', `/members/${editor.userId}`);
        const afterwards = await call(editor.token, 'GET', '/members');
        const again = await invite(owner, editor.email, 'viewer');
        const rejoined = await loginWith(
            google.register({ subject: `s-${crypto.randomUUID()}`, email: editor.email, name: 'Volta' }),
            again.token
        );

        expect(removal.status).toBe(204);
        expect(afterwards.status).toBe(401);
        expect(mailsTo(editor.email, 'member-removed')).toHaveLength(1);
        expect(departure.removed).toEqual([editor.userId]);
        expect(rejoined.status).toBe(200);
        expect(rejoined.body.user.role).toBe('viewer');
        expect((await call<ProblemBody>(owner.token, 'DELETE', `/members/${owner.userId}`)).status).toBe(400);
    });

    it('um Editor sai da conta, e o único Dono não sai', async () => {
        const owner = await signUp('owner');
        const editor = await joinAs(owner, 'editor', 'saida');

        const left = await call(editor.token, 'POST', '/members/me/leave');
        const soleOwner = await call<ProblemBody>(owner.token, 'POST', '/members/me/leave');

        expect(left.status).toBe(204);
        expect(mailsTo(editor.email, 'member-left')).toHaveLength(1);
        expect((await call(editor.token, 'GET', '/members')).status).toBe(401);
        expect(soleOwner.status).toBe(409);
        expect(soleOwner.body.type).toBe('members.last_owner');
    });

    it('Editor não convida nem vê e-mails alheios; Leitura segue lendo a lista', async () => {
        const owner = await signUp('owner');
        const editor = await joinAs(owner, 'editor', 'editor');
        await invite(owner, emailOf('pendente'), 'viewer');

        const forbidden = await call<ProblemBody>(editor.token, 'POST', '/members/invites', { email: emailOf('x'), role: 'viewer' });
        const list = await call<MembersBody>(editor.token, 'GET', '/members');

        expect(forbidden.status).toBe(403);
        expect(list.body.invites).toEqual([]);
        expect(list.body.members.find((member) => !member.isYou)?.email).toBeNull();
        expect(list.body.members.find((member) => member.isYou)?.email).toBe(editor.email);
    });

    it('excluir a conta com dois membros avisa os dois e não sobra nada', async () => {
        const owner = await signUp('owner');
        const editor = await joinAs(owner, 'editor', 'apagada');

        const deleted = await call(owner.token, 'DELETE', '/account', { confirmEmail: owner.email });

        expect(deleted.status).toBe(204);
        expect(mailsTo(owner.email, 'account-deleted')).toHaveLength(1);
        expect(mailsTo(editor.email, 'account-deleted-member')).toHaveLength(1);
        expect((await pg.query('SELECT 1 FROM "Users" WHERE "companyId" = $1', [owner.companyId])).rowCount).toBe(0);
        expect((await pg.query('SELECT 1 FROM "AccountInvites" WHERE "companyId" = $1', [owner.companyId])).rowCount).toBe(0);
    });

    it('o Dono de A não lista, não muda papel, não remove nem revoga em B, e o convite de A não põe ninguém em B', async () => {
        const a = await signUp('a');
        const b = await signUp('b');
        const bEditor = await joinAs(b, 'editor', 'b-editor');
        const bInvite = await invite(b, emailOf('b-pendente'), 'viewer');

        const patched = await call<ProblemBody>(a.token, 'PATCH', `/members/${bEditor.userId}`, { role: 'owner' });
        const removed = await call<ProblemBody>(a.token, 'DELETE', `/members/${bEditor.userId}`);
        const revoked = await call<ProblemBody>(a.token, 'DELETE', `/members/invites/${bInvite.body.invite.id}`);
        const resent = await call<ProblemBody>(a.token, 'POST', `/members/invites/${bInvite.body.invite.id}/resend`);
        const list = await call<MembersBody>(a.token, 'GET', '/members');
        const inviteA = await invite(a, emailOf('so-a'), 'editor');
        const joined = await loginWith(
            google.register({ subject: `s-${crypto.randomUUID()}`, email: emailOf('so-a'), name: 'X' }),
            inviteA.token
        );

        expect([patched.status, removed.status, revoked.status, resent.status]).toEqual([404, 404, 404, 404]);
        expect(list.body.members).toHaveLength(1);
        expect(joined.status).toBe(409);
        expect((await call<MembersBody>(b.token, 'GET', '/members')).body.members).toHaveLength(2);
    });

    it('reenviar troca o token (o antigo morre) e o 6º reenvio na hora dá 429', async () => {
        const owner = await signUp('owner');
        const email: string = emailOf('reenvio');
        const first = await invite(owner, email, 'viewer');

        const resent = await call<InviteBody>(owner.token, 'POST', `/members/invites/${first.body.invite.id}/resend`);
        const fresh: string = tokenOf(mailsTo(email, 'member-invited').at(-1));
        const statuses: number[] = [];
        for (let attempt: number = 0; attempt < 5; attempt += 1) {
            statuses.push((await call(owner.token, 'POST', `/members/invites/${first.body.invite.id}/resend`)).status);
        }

        expect(resent.status).toBe(200);
        expect(fresh).not.toBe(first.token);
        expect((await call(null, 'GET', `/invites/${first.token}`)).status).toBe(410);
        expect(statuses.at(-1)).toBe(429);
    });

    it('convidar o mesmo e-mail pendente reenvia, quem já é membro dá 409 e o limite conta os pendentes', async () => {
        const owner = await signUp('owner');
        const member = await joinAs(owner, 'viewer', 'membro');
        const email: string = emailOf('repetido');
        await invite(owner, email, 'viewer');

        const repeated = await invite(owner, email, 'editor');
        const alreadyMember = await call<ProblemBody>(owner.token, 'POST', '/members/invites', { email: member.email, role: 'viewer' });
        for (let index: number = 0; index < 7; index += 1) {
            await invite(owner, emailOf(`fila-${String(index)}`), 'viewer');
        }
        const overLimit = await call<ProblemBody>(owner.token, 'POST', '/members/invites', { email: emailOf('demais'), role: 'viewer' });

        expect(repeated.status).toBe(201);
        expect(mailsTo(email, 'member-invited')).toHaveLength(2);
        expect((await pg.query('SELECT 1 FROM "AccountInvites" WHERE email = $1', [email])).rowCount).toBe(1);
        expect(alreadyMember.body.type).toBe('invites.already_member');
        expect(overLimit.status).toBe(409);
        expect(overLimit.body.type).toBe('members.limit_reached');
    });

    it('o 21º convite no dia dá 429', async () => {
        const owner = await signUp('owner');
        let last: number = 0;

        for (let index: number = 0; index < 21; index += 1) {
            const sent = await invite(owner, emailOf(`dia-${String(index)}`), 'viewer');
            last = sent.status;
            if (sent.status === 201) {
                await call(owner.token, 'DELETE', `/members/invites/${sent.body.invite.id}`);
            }
        }

        expect(last).toBe(429);
    });

    it('a limpeza anonimiza só quem saiu há 30 dias ou mais', async () => {
        const owner = await signUp('owner');
        const old = await joinAs(owner, 'editor', 'antigo');
        const recent = await joinAs(owner, 'editor', 'recente');
        await call(owner.token, 'DELETE', `/members/${old.userId}`);
        await call(owner.token, 'DELETE', `/members/${recent.userId}`);
        await pg.query(`UPDATE "Users" SET "removedAt" = now() - interval '31 days' WHERE id = $1`, [old.userId]);

        const cleanup: MembersCleanupApplication = app.get(MembersCleanupApplication, { strict: false });
        const total: number = await app.get(AppContext).run({ requestId: 'tick', locale: 'pt-BR' }, async () => cleanup.anonymizeRemoved());
        const rows = await pg.query<{ id: string; email: string; name: string }>('SELECT id, email, name FROM "Users" WHERE id = ANY($1)', [
            [old.userId, recent.userId]
        ]);

        expect(total).toBe(1);
        expect(rows.rows.find((row) => row.id === old.userId)).toMatchObject({
            email: `${old.userId}@removed.invalid`,
            name: 'Pessoa removida'
        });
        expect(rows.rows.find((row) => row.id === recent.userId)?.email).toBe(recent.email);
    });
});
