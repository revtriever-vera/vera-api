import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { ThrottleService } from '../../../core/throttle/throttle.service';
import { EmailInUseError, LoginCodeCooldownError, LoginCodeInvalidError, LoginCodeSpentError } from '../domain/identity.errors';
import { LoginCode } from '../domain/identity.types';
import { LoginCodeDomain } from '../domain/login-code.domain';
import { IdentityLogService } from '../services/identity-log.service';
import { IdentityMetricsService } from '../services/identity-metrics.service';
import { LoginCodeHasher } from '../services/login-code-hasher.service';
import { LoginCodeMailer } from '../services/login-code-mailer.service';
import { LoginCompletionService } from '../services/login-completion.service';
import { EmailLoginApplication } from './email-login.application';

interface Setup {
    readonly application: EmailLoginApplication;
    readonly issue: ReturnType<typeof vi.fn>;
    readonly purgeExpired: ReturnType<typeof vi.fn>;
    readonly restore: ReturnType<typeof vi.fn>;
    readonly check: ReturnType<typeof vi.fn>;
    readonly send: ReturnType<typeof vi.fn>;
    readonly assertAllowed: ReturnType<typeof vi.fn>;
    readonly complete: ReturnType<typeof vi.fn>;
    readonly metrics: Record<string, ReturnType<typeof vi.fn>>;
}

const CONSUMED: LoginCode = { id: 'code-1', emailHash: 'hash(a@example.test)', codeHash: 'h', attempts: 2 } as LoginCode;

function setup(
    options: { previous?: (LoginCode | null)[]; issued?: boolean; check?: string; complete?: () => Promise<unknown> } = {}
): Setup {
    const previous: (LoginCode | null)[] = [...(options.previous ?? [null])];
    const issue: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(options.issued ?? true);
    const verdict: string = options.check ?? 'accepted';
    const check: ReturnType<typeof vi.fn> = vi
        .fn()
        .mockResolvedValue({ check: verdict, consumed: verdict === 'accepted' ? CONSUMED : null });
    const restore: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const purgeExpired: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(0);
    const send: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const assertAllowed: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined);
    const complete: ReturnType<typeof vi.fn> = vi.fn(options.complete ?? ((): Promise<unknown> => Promise.resolve({ isNewAccount: true })));
    const metrics: Record<string, ReturnType<typeof vi.fn>> = { loginCode: vi.fn(), login: vi.fn() };
    const codes: LoginCodeDomain = {
        findByEmailHash: vi.fn(async (): Promise<LoginCode | null> => Promise.resolve(previous.shift() ?? null)),
        issue,
        check,
        purgeExpired,
        restore
    } as unknown as LoginCodeDomain;
    const hasher: LoginCodeHasher = {
        emailHashOf: (email: string): string => `hash(${email})`,
        codeHashOf: (emailHash: string, code: string): string => `${emailHash}:${code}`
    } as unknown as LoginCodeHasher;
    const application: EmailLoginApplication = new EmailLoginApplication(
        codes,
        hasher,
        { send } as unknown as LoginCodeMailer,
        { assertAllowed } as unknown as ThrottleService,
        { complete } as unknown as LoginCompletionService,
        { get: () => ({ requestId: 'r', locale: 'en' }) } as unknown as AppContext,
        { loginCodeSent: vi.fn(), loginCodeRefused: vi.fn(), loginCodeAccepted: vi.fn() } as unknown as IdentityLogService,
        metrics as unknown as IdentityMetricsService
    );
    return { application, issue, purgeExpired, restore, check, send, assertAllowed, complete, metrics };
}

function recent(secondsAgo: number): LoginCode {
    return { issuedAt: new Date(Date.now() - secondsAgo * 1000) } as LoginCode;
}

describe('EmailLoginApplication', () => {
    beforeEach(() => {
        TransactionalContext.set({ withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => fn() } as unknown as DatabaseClient);
    });

    it('normaliza o e-mail, limita pelo hash e manda o código no idioma do pedido', async () => {
        const { application, issue, send, assertAllowed, metrics } = setup();

        await application.requestCode('  Ana@Example.TEST ');

        expect(assertAllowed).toHaveBeenCalledWith('login-code-request-email:hash(ana@example.test)', 5, 3600);
        expect(assertAllowed).toHaveBeenCalledWith('login-code-request-email-day:hash(ana@example.test)', 10, 86400);
        expect(issue).toHaveBeenCalledWith(
            'hash(ana@example.test)',
            expect.stringMatching(/^hash\(ana@example\.test\):\d{6}$/),
            expect.any(Date)
        );
        expect(send).toHaveBeenCalledWith('ana@example.test', expect.stringMatching(/^\d{6}$/), 'en');
        expect(metrics['loginCode']).toHaveBeenCalledWith('sent');
    });

    it('cada pedido que passa dos limites apaga os códigos vencidos antes de emitir o novo', async () => {
        const { application, issue, purgeExpired } = setup();

        await application.requestCode('ana@example.test');

        expect(purgeExpired).toHaveBeenCalledWith(expect.any(Date));
        expect(purgeExpired.mock.invocationCallOrder[0]).toBeLessThan(issue.mock.invocationCallOrder[0] ?? 0);
    });

    it('com código pedido há menos de 60 segundos responde cooldown sem gastar limite nem mandar e-mail', async () => {
        const { application, send, assertAllowed } = setup({ previous: [recent(15)] });

        const error: unknown = await application.requestCode('ana@example.test').catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(LoginCodeCooldownError);
        expect((error as LoginCodeCooldownError).retryAfterSeconds).toBe(45);
        expect(assertAllowed).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });

    it('quando outra requisição emitiu no meio, responde cooldown e não manda e-mail', async () => {
        const raced = setup({ previous: [null, recent(0)], issued: false });
        const vanished = setup({ previous: [null, null], issued: false });

        await expect(raced.application.requestCode('ana@example.test')).rejects.toBeInstanceOf(LoginCodeCooldownError);
        await expect(vanished.application.requestCode('ana@example.test')).rejects.toMatchObject({ retryAfterSeconds: 1 });
        expect(raced.send).not.toHaveBeenCalled();
        expect(vanished.send).not.toHaveBeenCalled();
    });

    it('verifica com a identidade de e-mail verificada e repassa convite e oferta', async () => {
        const { application, check, complete, assertAllowed } = setup();

        await application.verifyCode('Ana@Example.test', '123456', { ip: '203.0.113.1' }, { inviteToken: 'invite' });

        expect(assertAllowed).toHaveBeenCalledWith('login-code-verify-email:hash(ana@example.test)', 10, 900);
        expect(check).toHaveBeenCalledWith('hash(ana@example.test)', 'hash(ana@example.test):123456', expect.any(Date));
        expect(complete).toHaveBeenCalledWith(
            { provider: 'email', subject: 'ana@example.test', email: 'ana@example.test', emailVerified: true, name: null },
            { ip: '203.0.113.1' },
            { inviteToken: 'invite' }
        );
    });

    it('código errado e código gasto viram os erros do contrato, sem entrar', async () => {
        const invalid = setup({ check: 'invalid' });
        const spent = setup({ check: 'spent' });

        await expect(invalid.application.verifyCode('a@example.test', '000000', {}, {})).rejects.toBeInstanceOf(LoginCodeInvalidError);
        await expect(spent.application.verifyCode('a@example.test', '000000', {}, {})).rejects.toBeInstanceOf(LoginCodeSpentError);
        expect(invalid.complete).not.toHaveBeenCalled();
        expect(spent.metrics['loginCode']).toHaveBeenCalledWith('spent');
    });

    it('conta a falha do login e devolve o código consumido quando a conta recusa o login', async () => {
        const { application, metrics, restore } = setup({ complete: (): Promise<unknown> => Promise.reject(new EmailInUseError()) });

        await expect(application.verifyCode('a@example.test', '123456', {}, {})).rejects.toBeInstanceOf(EmailInUseError);
        expect(metrics['login']).toHaveBeenCalledWith('email', 'failed');
        expect(restore).toHaveBeenCalledWith(CONSUMED);
    });

    it('login concluído não devolve o código; falha que não é do contrato também não', async () => {
        const succeeded = setup();
        const crashed = setup({ complete: (): Promise<unknown> => Promise.reject(new Error('db down')) });

        await succeeded.application.verifyCode('a@example.test', '123456', {}, {});
        await expect(crashed.application.verifyCode('a@example.test', '123456', {}, {})).rejects.toThrow('db down');
        expect(succeeded.restore).not.toHaveBeenCalled();
        expect(crashed.restore).not.toHaveBeenCalled();
    });
});
