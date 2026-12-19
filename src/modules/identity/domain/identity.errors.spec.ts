import { describe, expect, it } from 'vitest';
import {
    AccountClosedError,
    AccountModulesEmptyError,
    EmailInUseError,
    EmailNotProvidedError,
    InvalidFacebookTokenError,
    InvalidGoogleTokenError,
    InvalidRefreshTokenError,
    LoginCodeCooldownError,
    LoginCodeInvalidError,
    LoginCodeSpentError,
    ProviderDisabledError,
    ProviderUnavailableError,
    ReusedRefreshTokenError,
    RoleForbiddenError,
    RouteRoleMissingError,
    UnauthorizedError
} from './identity.errors';

describe('identity errors', () => {
    it('expõe códigos e status estáveis', () => {
        expect(new UnauthorizedError()).toMatchObject({ code: 'identity.unauthorized', status: 401 });
        expect(new InvalidRefreshTokenError()).toMatchObject({ code: 'identity.invalid_refresh', status: 401 });
        expect(new AccountClosedError('company-1')).toMatchObject({ code: 'identity.account_closed', status: 401 });
        expect(new AccountModulesEmptyError()).toMatchObject({ code: 'account.modules_empty', status: 422 });
    });

    it('o reuso é indistinguível do refresh inválido para quem chama', () => {
        const reused: ReusedRefreshTokenError = new ReusedRefreshTokenError();

        expect(reused).toBeInstanceOf(InvalidRefreshTokenError);
        expect(reused.code).toBe('identity.invalid_refresh');
        expect(reused.name).toBe('InvalidRefreshTokenError');
    });

    it('expõe os códigos do login social', () => {
        expect(new InvalidGoogleTokenError()).toMatchObject({ code: 'identity.invalid_google_token', status: 401 });
        expect(new InvalidFacebookTokenError()).toMatchObject({ code: 'identity.invalid_facebook_token', status: 401 });
        expect(new ProviderDisabledError('google')).toMatchObject({ code: 'identity.provider_disabled', status: 503 });
        expect(new ProviderUnavailableError('facebook')).toMatchObject({ code: 'identity.provider_unavailable', status: 502 });
        expect(new EmailNotProvidedError('facebook')).toMatchObject({ code: 'identity.email_not_provided', status: 422 });
        expect(new EmailInUseError()).toMatchObject({ code: 'identity.email_in_use', status: 409 });
    });

    it('expõe os códigos do login por código, com o tempo que falta no meta e no Retry-After', () => {
        expect(new LoginCodeInvalidError()).toMatchObject({ code: 'identity.login_code_invalid', status: 400 });
        expect(new LoginCodeSpentError()).toMatchObject({ code: 'identity.login_code_spent', status: 400 });
        expect(new LoginCodeCooldownError(42)).toMatchObject({
            code: 'identity.login_code_cooldown',
            status: 429,
            meta: { retryAfterSeconds: 42 },
            retryAfterSeconds: 42
        });
    });

    it('expõe os códigos de papel insuficiente e de rota sem papel', () => {
        expect(new RoleForbiddenError('editor')).toMatchObject({
            code: 'members.forbidden_role',
            status: 403,
            meta: { required: 'editor' }
        });
        expect(new RouteRoleMissingError('POST /x')).toMatchObject({ code: 'core.route_role_missing', status: 500 });
    });
});
