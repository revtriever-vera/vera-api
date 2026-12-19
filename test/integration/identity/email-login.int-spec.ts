import { AddressInfo, Server } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';
import { AppModule } from '../../../src/app.module';
import { AppContext } from '../../../src/core/context/app-context.port';
import { MailerPort } from '../../../src/core/mail/mailer.port';
import { InvalidFacebookTokenError, InvalidGoogleTokenError } from '../../../src/modules/identity/domain/identity.errors';
import { LoginProvider, SocialIdentity } from '../../../src/modules/identity/domain/identity.types';
import { SocialIdentityVerifierPort } from '../../../src/modules/identity/ports/social-identity-verifier.port';
import { FacebookIdentityVerifier } from '../../../src/modules/identity/services/facebook-identity.verifier';
import { GoogleIdentityVerifier } from '../../../src/modules/identity/services/google-identity.verifier';
import { LoginCodeHasher } from '../../../src/modules/identity/services/login-code-hasher.service';
import { LoginCodesAccountEraser } from '../../../src/modules/identity/services/login-codes-account.eraser';
import { PlatformSeedService } from '../../../src/modules/identity/services/platform-seed.service';
import { CapturingMailer } from '../support/capturing-mailer';
import { createIsolatedDatabase, IsolatedDatabase } from '../support/isolated-database';
import { isolateRedisForWorker } from '../support/queue';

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

interface LoginBody {
    readonly outcome: string;
    readonly accessToken: string;
    readonly isNewAccount: boolean;
    readonly joinedAccount: boolean;
    readonly offer: { redeemed: boolean; reason: string | null } | null;
    readonly user: { id: string; email: string; role: string; companyId: string };
}

interface ProblemBody {
    readonly type: string;
    readonly status: number;
    readonly meta?: { retryAfterSeconds?: number };
}

interface Call<T> {
    readonly status: number;
    readonly body: T;
    readonly headers: Headers;
}

const COOKIE_NAME: string = 'rt_refresh';
const MINUTE_MS: number = 60_000;
const MAILER: CapturingMailer = new CapturingMailer();

describe('login com e-mail e código', () => {
    let app: INestApplication;
    let origin: string;
    let isolated: IsolatedDatabase;
    let pg: Client;
    const google: FakeVerifier = new FakeVerifier('google');
    const facebook: FakeVerifier = new FakeVerifier('facebook');

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('email_login');
        process.env['DATABASE_URL'] = isolated.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        process.env['DEPLOYMENT_MODE'] = 'hosted';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(GoogleIdentityVerifier)
            .useValue(google)
            .overrideProvider(FacebookIdentityVerifier)
            .useValue(facebook)
            .overrideProvider(MailerPort)
            .useValue(MAILER)
            .compile();
        app = testing.createNestApplication();
        app.use(cookieParser());
        await app.init();
        await app.listen(0);
        origin = `http://127.0.0.1:${String(((app.getHttpServer() as Server).address() as AddressInfo).port)}`;
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
    });

    afterAll(async () => {
        await pg.end();
        await app.close();
        await isolated.drop();
        delete process.env['DEPLOYMENT_MODE'];
    });

    beforeEach(async () => {
        await pg.query('DELETE FROM "Throttles"');
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    function emailOf(label: string): string {
        return `${label}-${crypto.randomUUID()}@example.test`;
    }

    async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}, token?: string): Promise<Call<T>> {
        const response: Response = await fetch(`${origin}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify(body)
        });
        const text: string = await response.text();
        return { status: response.status, body: (text.length > 0 ? JSON.parse(text) : null) as T, headers: response.headers };
    }

    async function requestCode(email: string, headers: Record<string, string> = {}): Promise<Call<ProblemBody>> {
        return post<ProblemBody>('/auth/email/code', { email }, headers);
    }

    async function verify(email: string, code: string, extra: Record<string, unknown> = {}): Promise<Call<LoginBody & ProblemBody>> {
        return post<LoginBody & ProblemBody>('/auth/email/verify', { email, code, ...extra });
    }

    async function signIn(email: string, extra: Record<string, unknown> = {}): Promise<Call<LoginBody & ProblemBody>> {
        expect((await requestCode(email)).status).toBe(202);
        return verify(email, MAILER.latestCodeFor(email), extra);
    }

    function otherCode(code: string): string {
        return String((Number(code) + 1) % 1_000_000).padStart(6, '0');
    }

    function advance(ms: number): void {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(Date.now() + ms));
    }

    async function count(table: string): Promise<number> {
        const result = await pg.query<{ total: string }>(`SELECT count(*) AS total FROM "${table}"`);
        return Number(result.rows[0]?.total);
    }

    async function seedOffer(): Promise<string> {
        const token: string = `offer-${crypto.randomUUID()}`;
        await pg.query(
            `INSERT INTO "SignupLinks" (id, token, label, "trialKind", "trialDays", rules, "maxUses", "expiresAt")
             VALUES ($1, $2, 'Parceria', 'no_card', 14, $3::jsonb, 100, $4)`,
            [
                crypto.randomUUID(),
                token,
                JSON.stringify([{ percent: 50, fromCycle: 1, toCycle: 3 }]),
                new Date(Date.now() + 30 * 24 * 60 * MINUTE_MS)
            ]
        );
        return token;
    }

    it('e-mail novo: o código chega pelo mailer, entra, cria a conta, seta o cookie e grava o provedor email', async () => {
        const email: string = emailOf('novo');
        const before = { companies: await count('Companies'), users: await count('Users') };

        const sent = await requestCode(email);
        const mail = MAILER.latestFor(email);
        const response = await verify(email, MAILER.latestCodeFor(email));

        expect(sent.body).toEqual({ resendAfterSeconds: 60, expiresInSeconds: 600 });
        expect(mail).toMatchObject({ template: 'login-code', locale: 'pt-BR', ephemeral: true, props: { minutes: '10' } });
        expect(mail.props['code']).toMatch(/^\d{6}$/);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
            outcome: 'authenticated',
            isNewAccount: true,
            joinedAccount: false,
            user: { email, role: 'owner' }
        });
        expect(response.headers.getSetCookie().some((entry: string) => entry.startsWith(`${COOKIE_NAME}=`))).toBe(true);
        expect({ companies: await count('Companies'), users: await count('Users') }).toEqual({
            companies: before.companies + 1,
            users: before.users + 1
        });
        const identity = await pg.query<{ provider: string; subject: string; emailVerified: boolean }>(
            'SELECT provider, subject, "emailVerified" FROM "AuthIdentities" WHERE "userId" = $1',
            [response.body.user.id]
        );
        expect(identity.rows).toEqual([{ provider: 'email', subject: email, emailVerified: true }]);
        const me = await fetch(`${origin}/auth/me`, { headers: { authorization: `Bearer ${response.body.accessToken}` } });
        expect(((await me.json()) as { loginProvider: string }).loginProvider).toBe('email');
    });

    it('a tabela guarda só hashes: nem o e-mail nem o código aparecem em claro', async () => {
        const email: string = emailOf('hash');

        await requestCode(email);
        const code: string = MAILER.latestCodeFor(email);

        const rows = await pg.query<Record<string, unknown>>('SELECT * FROM "LoginCodes"');
        const dump: string = JSON.stringify(rows.rows);
        expect(dump).not.toContain(email);
        expect(dump).not.toContain(code);
        const throttles = await pg.query<{ key: string }>('SELECT key FROM "Throttles"');
        expect(JSON.stringify(throttles.rows)).not.toContain(email);
    });

    it('usuário criado pelo Google com o mesmo e-mail cai na mesma conta, sem conta nova', async () => {
        const email: string = emailOf('google');
        const viaGoogle = await post<LoginBody>('/auth/google', {
            idToken: google.register({ subject: `g-${crypto.randomUUID()}`, email })
        });
        const companies: number = await count('Companies');

        const response = await signIn(email);

        expect(response.status).toBe(200);
        expect(response.body.isNewAccount).toBe(false);
        expect(response.body.user.id).toBe(viaGoogle.body.user.id);
        expect(response.body.user.companyId).toBe(viaGoogle.body.user.companyId);
        expect(await count('Companies')).toBe(companies);
    });

    it('usuário de e-mail não verificado (Facebook) recebe identity.email_in_use e nenhuma conta nasce', async () => {
        const email: string = emailOf('facebook');
        await post<LoginBody>('/auth/facebook', { accessToken: facebook.register({ subject: `fb-${crypto.randomUUID()}`, email }) });
        const before = { companies: await count('Companies'), users: await count('Users'), identities: await count('AuthIdentities') };

        const response = await signIn(email);

        expect(response.status).toBe(409);
        expect(response.body.type).toBe('identity.email_in_use');
        expect({ companies: await count('Companies'), users: await count('Users'), identities: await count('AuthIdentities') }).toEqual(
            before
        );
    });

    it('código errado: 4 vezes invalid, a 5ª spent, e o código certo não entra mais', async () => {
        const email: string = emailOf('errado');
        await requestCode(email);
        const code: string = MAILER.latestCodeFor(email);

        const types: string[] = [];
        for (let attempt: number = 0; attempt < 5; attempt += 1) {
            types.push((await verify(email, otherCode(code))).body.type);
        }
        const right = await verify(email, code);

        expect(types).toEqual([
            'identity.login_code_invalid',
            'identity.login_code_invalid',
            'identity.login_code_invalid',
            'identity.login_code_invalid',
            'identity.login_code_spent'
        ]);
        expect(right.status).toBe(400);
        expect(right.body.type).toBe('identity.login_code_spent');
    });

    it('código vencido depois de 10 minutos responde spent', async () => {
        const email: string = emailOf('vencido');
        await requestCode(email);
        const code: string = MAILER.latestCodeFor(email);

        advance(10 * MINUTE_MS);
        const response = await verify(email, code);

        expect(response.status).toBe(400);
        expect(response.body.type).toBe('identity.login_code_spent');
    });

    it('código reutilizado responde spent', async () => {
        const email: string = emailOf('reuso');
        const first = await signIn(email);
        const code: string = MAILER.latestCodeFor(email);

        const again = await verify(email, code);

        expect(first.status).toBe(200);
        expect(again.status).toBe(400);
        expect(again.body.type).toBe('identity.login_code_spent');
    });

    it('pedir de novo antes de 60 segundos responde 429 com o tempo que falta no corpo e no Retry-After, sem mandar e-mail', async () => {
        const email: string = emailOf('cedo');
        await requestCode(email);
        const sent: number = MAILER.sent.length;

        advance(20 * 1000);
        const response = await requestCode(email);

        expect(response.status).toBe(429);
        expect(response.body.type).toBe('identity.login_code_cooldown');
        expect(response.body.meta?.retryAfterSeconds).toBe(40);
        expect(response.headers.get('retry-after')).toBe('40');
        expect(MAILER.sent).toHaveLength(sent);
    });

    it('um código novo invalida o anterior, e o novo entra', async () => {
        const email: string = emailOf('novo-codigo');
        await requestCode(email);
        const previous: string = MAILER.latestCodeFor(email);

        advance(61 * 1000);
        expect((await requestCode(email)).status).toBe(202);
        const current: string = MAILER.latestCodeFor(email);
        const old = previous === current ? null : await verify(email, previous);
        const fresh = await verify(email, current);

        expect(old?.body.type ?? 'identity.login_code_invalid').toBe('identity.login_code_invalid');
        expect(fresh.status).toBe(200);
    });

    it('cada pedido apaga os códigos vencidos de qualquer e-mail e mantém os que ainda valem', async () => {
        const seeded: { label: string; expiresAt: Date }[] = [
            { label: 'vencido-a', expiresAt: new Date(Date.now() - MINUTE_MS) },
            { label: 'vencido-b', expiresAt: new Date(Date.now() - 24 * 60 * MINUTE_MS) },
            { label: 'valendo', expiresAt: new Date(Date.now() + 5 * MINUTE_MS) }
        ];
        const hashes: string[] = [];
        for (const row of seeded) {
            const emailHash: string = `seed-${row.label}-${crypto.randomUUID()}`;
            hashes.push(emailHash);
            await pg.query(`INSERT INTO "LoginCodes" (id, "emailHash", "codeHash", "issuedAt", "expiresAt") VALUES ($1, $2, 'x', $3, $3)`, [
                crypto.randomUUID(),
                emailHash,
                row.expiresAt
            ]);
        }
        const email: string = emailOf('limpeza');

        expect((await requestCode(email)).status).toBe(202);
        const left = await pg.query<{ emailHash: string }>('SELECT "emailHash" FROM "LoginCodes" WHERE "emailHash" = ANY($1)', [hashes]);
        const fresh = await pg.query('SELECT 1 FROM "LoginCodes" WHERE "emailHash" = $1', [app.get(LoginCodeHasher).emailHashOf(email)]);

        expect(left.rows.map((row: { emailHash: string }) => row.emailHash)).toEqual([hashes[2]]);
        expect(fresh.rowCount).toBe(1);
    });

    it('reemitir o código troca o id da linha, para uma limpeza em curso não apagar o código novo', async () => {
        const email: string = emailOf('reemissao');
        const emailHash: string = app.get(LoginCodeHasher).emailHashOf(email);
        await requestCode(email);
        const before = await pg.query<{ id: string }>('SELECT id FROM "LoginCodes" WHERE "emailHash" = $1', [emailHash]);

        advance(61 * 1000);
        expect((await requestCode(email)).status).toBe(202);
        const after = await pg.query<{ id: string }>('SELECT id FROM "LoginCodes" WHERE "emailHash" = $1', [emailHash]);

        expect(after.rows[0]?.id).toBeDefined();
        expect(after.rows[0]?.id).not.toBe(before.rows[0]?.id);
    });

    it('o pedido para e-mail sem conta devolve a mesma resposta HTTP que para e-mail com conta', async () => {
        const known: string = emailOf('com-conta');
        await signIn(known);
        advance(61 * 1000);

        const withAccount = await requestCode(known);
        const withoutAccount = await requestCode(emailOf('sem-conta'));

        expect(withAccount.status).toBe(withoutAccount.status);
        expect(withAccount.body).toEqual(withoutAccount.body);
        expect(withAccount.headers.get('content-type')).toBe(withoutAccount.headers.get('content-type'));
    });

    it('o e-mail sai no idioma do pedido', async () => {
        const email: string = emailOf('english');

        await requestCode(email, { 'accept-language': 'en-US' });

        expect(MAILER.latestFor(email).locale).toBe('en');
    });

    it('com inviteToken a pessoa entra na company do convite', async () => {
        const owner = await signIn(emailOf('dono'));
        const invited: string = emailOf('convidada');
        const sent = await post<{ invite: { id: string } }>(
            '/members/invites',
            { email: invited, role: 'editor' },
            {},
            owner.body.accessToken
        );
        const inviteToken: string = (MAILER.latestFor(invited).props['link'] ?? '').split('/convite/')[1] ?? '';

        const response = await signIn(invited, { inviteToken });

        expect(sent.status).toBe(201);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
            joinedAccount: true,
            isNewAccount: false,
            user: { companyId: owner.body.user.companyId, role: 'editor' }
        });
    });

    it('login recusado depois do código certo devolve o código: convite vencido dá 410 e o mesmo código entra sem o convite', async () => {
        const email: string = emailOf('convite-vencido');
        const emailHash: string = app.get(LoginCodeHasher).emailHashOf(email);
        await requestCode(email);
        const code: string = MAILER.latestCodeFor(email);
        const accounts: number = await count('Companies');

        const refused = await verify(email, code, { inviteToken: `stale-${crypto.randomUUID()}` });
        const kept = await pg.query<{ attempts: number }>('SELECT attempts FROM "LoginCodes" WHERE "emailHash" = $1', [emailHash]);
        const accepted = await verify(email, code);

        expect(refused.status).toBe(410);
        expect(refused.body.type).toBe('invites.invalid');
        expect(kept.rows).toEqual([{ attempts: 0 }]);
        expect(accepted.status).toBe(200);
        expect(accepted.body.isNewAccount).toBe(true);
        expect(await count('Companies')).toBe(accounts + 1);
        expect((await verify(email, code)).body.type).toBe('identity.login_code_spent');
    });

    it('com offerToken a oferta é resgatada', async () => {
        const offerToken: string = await seedOffer();

        const response = await signIn(emailOf('oferta'), { offerToken });

        expect(response.status).toBe(200);
        expect(response.body.offer).toEqual({ redeemed: true, reason: null });
    });

    it('o console de administração não aceita o código: sem audiência no corpo e pessoa da plataforma recusada', async () => {
        const adminEmail: string = emailOf('admin');
        const context: AppContext = app.get(AppContext);
        await context.run({ requestId: 'seed', locale: 'pt-BR' }, async () => app.get(PlatformSeedService).seed(adminEmail));
        await requestCode(adminEmail);
        const code: string = MAILER.latestCodeFor(adminEmail);
        const sessions: number = await count('Sessions');
        const identities: number = await count('AuthIdentities');

        const withAudience = await verify(adminEmail, code, { audience: 'admin' });
        const response = await verify(adminEmail, code);

        expect(withAudience.status).toBe(400);
        expect(response.status).toBe(403);
        expect(response.body.type).toBe('identity.admin_audience_required');
        expect(await count('Sessions')).toBe(sessions);
        expect(await count('AuthIdentities')).toBe(identities);
    });

    it('o 6º pedido do mesmo e-mail na hora responde core.too_many_attempts', async () => {
        const email: string = emailOf('limite');
        const statuses: number[] = [];
        for (let attempt: number = 0; attempt < 6; attempt += 1) {
            advance(61 * 1000);
            statuses.push((await requestCode(email)).status);
        }

        expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
    });

    it('o 11º pedido do mesmo e-mail em 24 horas responde core.too_many_attempts, mesmo abaixo do limite da hora', async () => {
        const email: string = emailOf('limite-dia');
        const emailHash: string = app.get(LoginCodeHasher).emailHashOf(email);
        await pg.query(`INSERT INTO "Throttles" (id, key, "windowStartedAt", count) VALUES ($1, $2, now() - interval '20 hours', 10)`, [
            crypto.randomUUID(),
            `login-code-request-email-day:${emailHash}`
        ]);

        const response = await requestCode(email);

        expect(response.status).toBe(429);
        expect(response.body.type).toBe('core.too_many_attempts');
        expect(await pg.query('SELECT 1 FROM "LoginCodes" WHERE "emailHash" = $1', [emailHash])).toMatchObject({ rowCount: 0 });
    });

    it('a 21ª requisição de código do mesmo IP na hora responde 429', async () => {
        const statuses: number[] = [];
        for (let attempt: number = 0; attempt < 21; attempt += 1) {
            statuses.push((await requestCode(emailOf('ip'))).status);
        }

        expect(statuses.slice(0, 20).every((status: number) => status === 202)).toBe(true);
        expect(statuses[20]).toBe(429);
    });

    it('a 11ª verificação do mesmo e-mail na janela responde core.too_many_attempts', async () => {
        const email: string = emailOf('verificacoes');
        const types: string[] = [];
        for (let attempt: number = 0; attempt < 11; attempt += 1) {
            types.push((await verify(email, '000000')).body.type);
        }

        expect(types.slice(0, 10).every((type: string) => type === 'identity.login_code_spent')).toBe(true);
        expect(types[10]).toBe('core.too_many_attempts');
    });

    it('apagar a conta limpa o código pendente dos e-mails da company', async () => {
        const email: string = emailOf('apagar');
        const account = await signIn(email);
        advance(61 * 1000);
        await requestCode(email);
        const before: number = await count('LoginCodes');

        const context: AppContext = app.get(AppContext);
        const erased: number = await context.run({ requestId: 'erase', locale: 'pt-BR' }, async () =>
            app.get(LoginCodesAccountEraser).eraseAll(account.body.user.companyId)
        );

        expect(erased).toBe(1);
        expect(await count('LoginCodes')).toBe(before - 1);
    });

    it('corpo inválido responde 400', async () => {
        expect((await requestCode('nao-e-email')).status).toBe(400);
        expect((await verify(emailOf('x'), '12345')).status).toBe(400);
    });
});
