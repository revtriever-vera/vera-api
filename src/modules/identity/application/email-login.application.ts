import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { AppError } from '../../../shared/errors/app.error';
import { ThrottleService } from '../../../core/throttle/throttle.service';
import { LoginCodeCooldownError, LoginCodeInvalidError, LoginCodeSpentError } from '../domain/identity.errors';
import { LOGIN_OUTCOMES, LOGIN_PROVIDERS, LoginCode, SocialIdentity } from '../domain/identity.types';
import { normalizeEmail } from '../domain/invite-rules';
import { LoginCodeDomain, LoginCodeVerdict } from '../domain/login-code.domain';
import { cooldownLeftSeconds, generateLoginCode, LOGIN_CODE_CHECKS, LOGIN_CODE_OUTCOMES, LoginCodeCheck } from '../domain/login-code-rules';
import { RequestMeta } from '../ports/session-issuer.port';
import { IdentityLogService } from '../services/identity-log.service';
import { IdentityMetricsService } from '../services/identity-metrics.service';
import { LoginCodeHasher } from '../services/login-code-hasher.service';
import { LoginCodeMailer } from '../services/login-code-mailer.service';
import { LoginCompletionService, LoginLinks, LoginResult } from '../services/login-completion.service';

const ONE_HOUR_SECONDS: number = 60 * 60;
const FIFTEEN_MINUTES_SECONDS: number = 15 * 60;
const ONE_DAY_SECONDS: number = 24 * ONE_HOUR_SECONDS;
const REQUESTS_PER_EMAIL_PER_HOUR: number = 5;
const REQUESTS_PER_EMAIL_PER_DAY: number = 10;
const VERIFICATIONS_PER_EMAIL_PER_WINDOW: number = 10;
const MIN_RETRY_AFTER_SECONDS: number = 1;

@Injectable()
export class EmailLoginApplication {
    public constructor(
        private readonly codes: LoginCodeDomain,
        private readonly hasher: LoginCodeHasher,
        private readonly mailer: LoginCodeMailer,
        private readonly throttle: ThrottleService,
        private readonly completion: LoginCompletionService,
        private readonly context: AppContext,
        private readonly logs: IdentityLogService,
        private readonly metrics: IdentityMetricsService
    ) {}

    public async requestCode(email: string): Promise<void> {
        const normalized: string = normalizeEmail(email);
        const emailHash: string = this.hasher.emailHashOf(normalized);
        const now: Date = new Date();
        await this.assertNotCoolingDown(emailHash, now);
        await this.throttle.assertAllowed(`login-code-request-email:${emailHash}`, REQUESTS_PER_EMAIL_PER_HOUR, ONE_HOUR_SECONDS);
        await this.throttle.assertAllowed(`login-code-request-email-day:${emailHash}`, REQUESTS_PER_EMAIL_PER_DAY, ONE_DAY_SECONDS);
        await this.codes.purgeExpired(now);
        const code: string = generateLoginCode();
        if (!(await this.codes.issue(emailHash, this.hasher.codeHashOf(emailHash, code), now))) {
            await this.assertNotCoolingDown(emailHash, now);
            throw new LoginCodeCooldownError(MIN_RETRY_AFTER_SECONDS);
        }
        await this.mailer.send(normalized, code, this.context.get().locale);
        this.logs.loginCodeSent();
        this.metrics.loginCode(LOGIN_CODE_OUTCOMES.sent);
    }

    public async verifyCode(email: string, code: string, meta: RequestMeta, links: LoginLinks): Promise<LoginResult> {
        const normalized: string = normalizeEmail(email);
        const emailHash: string = this.hasher.emailHashOf(normalized);
        await this.throttle.assertAllowed(
            `login-code-verify-email:${emailHash}`,
            VERIFICATIONS_PER_EMAIL_PER_WINDOW,
            FIFTEEN_MINUTES_SECONDS
        );
        const verdict: LoginCodeVerdict = await this.checkCode(emailHash, this.hasher.codeHashOf(emailHash, code));
        this.assertAccepted(verdict.check);
        this.logs.loginCodeAccepted();
        this.metrics.loginCode(LOGIN_CODE_OUTCOMES.accepted);
        try {
            return await this.completion.complete(this.identityOf(normalized), meta, links);
        } catch (error: unknown) {
            this.metrics.login(LOGIN_PROVIDERS.email, LOGIN_OUTCOMES.failed);
            await this.giveBack(verdict.consumed, error);
            throw error;
        }
    }

    @UsingTransaction()
    private async checkCode(emailHash: string, codeHash: string): Promise<LoginCodeVerdict> {
        return this.codes.check(emailHash, codeHash, new Date());
    }

    private async giveBack(consumed: LoginCode | null, error: unknown): Promise<void> {
        if (consumed === null || !(error instanceof AppError)) {
            return;
        }
        await this.codes.restore(consumed);
    }

    private async assertNotCoolingDown(emailHash: string, now: Date): Promise<void> {
        const previous: LoginCode | null = await this.codes.findByEmailHash(emailHash);
        const left: number = previous === null ? 0 : cooldownLeftSeconds(previous, now);
        if (left > 0) {
            this.logs.loginCodeRefused(LOGIN_CODE_OUTCOMES.cooldown);
            this.metrics.loginCode(LOGIN_CODE_OUTCOMES.cooldown);
            throw new LoginCodeCooldownError(left);
        }
    }

    private assertAccepted(check: LoginCodeCheck): void {
        if (check === LOGIN_CODE_CHECKS.accepted) {
            return;
        }
        this.logs.loginCodeRefused(check);
        this.metrics.loginCode(check);
        throw check === LOGIN_CODE_CHECKS.invalid ? new LoginCodeInvalidError() : new LoginCodeSpentError();
    }

    private identityOf(email: string): SocialIdentity {
        return { provider: LOGIN_PROVIDERS.email, subject: email, email, emailVerified: true, name: null };
    }
}
