import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { ApiProblemResponse } from '../../../core/http/api-problem.decorator';
import { ApiZodBody, ApiZodResponse } from '../../../core/http/api-zod.decorators';
import { clientIp } from '../../../core/http/client-ip';
import { RateLimit } from '../../../core/throttle/rate-limit.decorator';
import { ProfileApplication, SessionProfile } from '../application/profile.application';
import { SessionApplication } from '../application/session.application';
import { EmailLoginApplication } from '../application/email-login.application';
import { SocialLoginApplication, SocialLoginResult } from '../application/social-login.application';
import { LOGIN_CODE_COOLDOWN_SECONDS, LOGIN_CODE_TTL_SECONDS } from '../domain/login-code-rules';
import { LOGIN_AUDIENCES, LOGIN_PROVIDERS, LoginProvider } from '../domain/identity.types';
import { AuthTokens, RequestMeta } from '../ports/session-issuer.port';
import { JwtAuthGuard } from '../services/jwt-auth.guard';
import { RequiresRole } from '../services/requires-role.decorator';
import { RolesGuard } from '../services/roles.guard';
import { RefreshCookieAdapter } from '../services/refresh-cookie.adapter';
import {
    FacebookLoginDto,
    facebookLoginSchema,
    GoogleLoginDto,
    googleLoginSchema,
    LoginCodeRequestDto,
    loginCodeRequestSchema,
    LoginCodeSent,
    loginCodeSentSchema,
    LoginCodeVerifyDto,
    loginCodeVerifySchema,
    LoginResponse,
    loginResponseSchema,
    meResponseSchema,
    SessionResponse,
    sessionResponseSchema,
    UpdatePreferencesDto,
    updatePreferencesSchema
} from '../validation/auth.schemas';
import { GoogleLoginResponse, googleLoginResponseSchema } from '../validation/totp.schemas';

const SOCIAL_LOGIN_LIMIT: number = 30;
const SOCIAL_LOGIN_WINDOW_SECONDS: number = 15 * 60;
const CODE_REQUEST_IP_LIMIT: number = 20;
const CODE_REQUEST_IP_WINDOW_SECONDS: number = 60 * 60;
const CODE_VERIFY_IP_LIMIT: number = 30;
const CODE_VERIFY_IP_WINDOW_SECONDS: number = 15 * 60;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
    public constructor(
        private readonly session: SessionApplication,
        private readonly socialLogin: SocialLoginApplication,
        private readonly emailLogin: EmailLoginApplication,
        private readonly profile: ProfileApplication,
        private readonly refreshCookie: RefreshCookieAdapter
    ) {}

    @Post('google')
    @HttpCode(HttpStatus.OK)
    @RateLimit({
        key: 'auth-social',
        limit: SOCIAL_LOGIN_LIMIT,
        windowSeconds: SOCIAL_LOGIN_WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiOperation({
        summary: 'Sign in (or sign up) with a Google ID token',
        description:
            'Verifies the ID token against Google, then signs the person in. A person never seen before gets a company and an ' +
            'owner user in the same call. Sets the rt_refresh cookie. With audience `admin` no session is issued: the answer is ' +
            'a `totp_required` challenge (authenticator already active) or a `totp_enrollment_required` setup token, and the session ' +
            'only comes from the /auth/totp endpoints.'
    })
    @ApiZodBody(googleLoginSchema)
    @ApiZodResponse({
        status: 200,
        description: 'Session issued (refresh cookie set), or the second-factor step for audience `admin`',
        schema: googleLoginResponseSchema
    })
    @ApiProblemResponse({
        status: 401,
        description: 'Invalid Google token (identity.invalid_google_token)',
        example: { type: 'identity.invalid_google_token', title: 'InvalidGoogleTokenError', status: 401 }
    })
    @ApiProblemResponse({
        status: 409,
        description:
            'Email already belongs to an account that cannot be linked (identity.email_in_use). With an invite: the verified email is not the invited one (invites.email_mismatch) or the person already has an account with data or with other people (members.account_not_empty)',
        example: { type: 'identity.email_in_use', title: 'EmailInUseError', status: 409 }
    })
    @ApiProblemResponse({
        status: 410,
        description: 'The invite does not exist, expired, was revoked or was already used (invites.invalid)',
        example: { type: 'invites.invalid', title: 'InviteInvalidError', status: 410 }
    })
    @ApiProblemResponse({
        status: 403,
        description:
            'Audience `admin` with a person outside the platform company (identity.platform_only), or the app audience with a person of the platform company (identity.admin_audience_required)',
        example: { type: 'identity.platform_only', title: 'PlatformOnlyError', status: 403 }
    })
    @ApiProblemResponse({
        status: 404,
        description: 'Audience `admin` in a self-hosted deployment (identity.platform_disabled)',
        example: { type: 'identity.platform_disabled', title: 'PlatformDisabledError', status: 404 }
    })
    @ApiProblemResponse({
        status: 429,
        description: 'Too many attempts from this IP (core.too_many_attempts)',
        example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
    })
    @ApiProblemResponse({
        status: 503,
        description: 'Google sign-in not configured (identity.provider_disabled)',
        example: { type: 'identity.provider_disabled', title: 'ProviderDisabledError', status: 503 }
    })
    public async google(
        @Body() body: GoogleLoginDto,
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response
    ): Promise<GoogleLoginResponse> {
        if (body.audience === LOGIN_AUDIENCES.admin) {
            return this.socialLogin.loginAdmin(body.idToken, this.meta(req));
        }
        return this.signIn(LOGIN_PROVIDERS.google, body.idToken, { invite: body.inviteToken, offer: body.offerToken }, req, res);
    }

    @Post('facebook')
    @HttpCode(HttpStatus.OK)
    @RateLimit({
        key: 'auth-social',
        limit: SOCIAL_LOGIN_LIMIT,
        windowSeconds: SOCIAL_LOGIN_WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiOperation({
        summary: 'Sign in (or sign up) with a Facebook access token',
        description:
            'Verifies the access token against the Graph API, then signs the person in. A person never seen before gets a company ' +
            'and an owner user in the same call. Facebook never links to an existing account by email. Sets the rt_refresh cookie.'
    })
    @ApiZodBody(facebookLoginSchema)
    @ApiZodResponse({ status: 200, description: 'Session issued — refresh cookie set', schema: loginResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Invalid Facebook token (identity.invalid_facebook_token)',
        example: { type: 'identity.invalid_facebook_token', title: 'InvalidFacebookTokenError', status: 401 }
    })
    @ApiProblemResponse({
        status: 409,
        description:
            'Email already belongs to an account that cannot be linked (identity.email_in_use). With an invite: the verified email is not the invited one (invites.email_mismatch) or the person already has an account with data or with other people (members.account_not_empty)',
        example: { type: 'identity.email_in_use', title: 'EmailInUseError', status: 409 }
    })
    @ApiProblemResponse({
        status: 422,
        description: 'Facebook account did not share an email (identity.email_not_provided)',
        example: { type: 'identity.email_not_provided', title: 'EmailNotProvidedError', status: 422 }
    })
    @ApiProblemResponse({
        status: 410,
        description: 'The invite does not exist, expired, was revoked or was already used (invites.invalid)',
        example: { type: 'invites.invalid', title: 'InviteInvalidError', status: 410 }
    })
    @ApiProblemResponse({
        status: 429,
        description: 'Too many attempts from this IP (core.too_many_attempts)',
        example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
    })
    @ApiProblemResponse({
        status: 502,
        description: 'Facebook did not answer (identity.provider_unavailable)',
        example: { type: 'identity.provider_unavailable', title: 'ProviderUnavailableError', status: 502 }
    })
    @ApiProblemResponse({
        status: 503,
        description: 'Facebook sign-in not configured (identity.provider_disabled)',
        example: { type: 'identity.provider_disabled', title: 'ProviderDisabledError', status: 503 }
    })
    public async facebook(
        @Body() body: FacebookLoginDto,
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response
    ): Promise<LoginResponse> {
        return this.signIn(LOGIN_PROVIDERS.facebook, body.accessToken, { invite: body.inviteToken, offer: body.offerToken }, req, res);
    }

    @Post('email/code')
    @HttpCode(HttpStatus.ACCEPTED)
    @RateLimit({
        key: 'auth-login-code-request',
        limit: CODE_REQUEST_IP_LIMIT,
        windowSeconds: CODE_REQUEST_IP_WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiOperation({
        summary: 'Send a sign-in code to an email',
        description:
            'Sends a 6-digit code, valid for 10 minutes and usable once, in the locale of the request. The answer is the same whether ' +
            'or not an account exists for the email: an unknown email gets the code too, because entering it creates the account. ' +
            'A new code replaces the previous one. Asking again within 60 seconds answers 429 with the seconds left. Only for the app: ' +
            'the platform admin keeps signing in with Google and the second factor.'
    })
    @ApiZodBody(loginCodeRequestSchema)
    @ApiZodResponse({ status: 202, description: 'Code sent (queued for delivery)', schema: loginCodeSentSchema })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid payload (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    @ApiProblemResponse({
        status: 429,
        description:
            'A code was sent to this email less than 60 seconds ago (identity.login_code_cooldown, seconds left in meta.retryAfterSeconds ' +
            'and in the Retry-After header), or too many requests for this email or from this IP (core.too_many_attempts)',
        example: {
            type: 'identity.login_code_cooldown',
            title: 'LoginCodeCooldownError',
            status: 429,
            meta: { retryAfterSeconds: 42 }
        }
    })
    public async requestLoginCode(@Body() body: LoginCodeRequestDto): Promise<LoginCodeSent> {
        await this.emailLogin.requestCode(body.email);
        return { resendAfterSeconds: LOGIN_CODE_COOLDOWN_SECONDS, expiresInSeconds: LOGIN_CODE_TTL_SECONDS };
    }

    @Post('email/verify')
    @HttpCode(HttpStatus.OK)
    @RateLimit({
        key: 'auth-login-code-verify',
        limit: CODE_VERIFY_IP_LIMIT,
        windowSeconds: CODE_VERIFY_IP_WINDOW_SECONDS,
        identify: (subject) => subject.ip
    })
    @ApiOperation({
        summary: 'Sign in (or sign up) with the code sent by email',
        description:
            'Checks the code and signs the person in exactly like the social sign-in: a person never seen before gets a company and an ' +
            'owner user, an account whose email was verified (created with Google) is entered, and an account whose email was never ' +
            'verified (created with Facebook) is refused with identity.email_in_use. Each code allows 5 attempts; the 5th wrong one ' +
            'spends it. Sets the rt_refresh cookie. Only for the app audience.'
    })
    @ApiZodBody(loginCodeVerifySchema)
    @ApiZodResponse({ status: 200, description: 'Session issued — refresh cookie set', schema: loginResponseSchema })
    @ApiProblemResponse({
        status: 400,
        description:
            'Wrong code with attempts left (identity.login_code_invalid); code expired, already used, replaced, never requested or ' +
            'out of attempts, including the 5th wrong attempt (identity.login_code_spent); or invalid payload (validation_failed)',
        example: { type: 'identity.login_code_invalid', title: 'LoginCodeInvalidError', status: 400 }
    })
    @ApiProblemResponse({
        status: 409,
        description:
            'Email already belongs to an account that cannot be linked (identity.email_in_use). With an invite: the email is not the invited one (invites.email_mismatch) or the person already has an account with data or with other people (members.account_not_empty)',
        example: { type: 'identity.email_in_use', title: 'EmailInUseError', status: 409 }
    })
    @ApiProblemResponse({
        status: 403,
        description:
            'The email belongs to a person of the platform company, who signs in through the admin only (identity.admin_audience_required)',
        example: { type: 'identity.admin_audience_required', title: 'AdminAudienceRequiredError', status: 403 }
    })
    @ApiProblemResponse({
        status: 410,
        description: 'The invite does not exist, expired, was revoked or was already used (invites.invalid)',
        example: { type: 'invites.invalid', title: 'InviteInvalidError', status: 410 }
    })
    @ApiProblemResponse({
        status: 429,
        description: 'Too many attempts for this email or from this IP (core.too_many_attempts)',
        example: { type: 'core.too_many_attempts', title: 'TooManyAttemptsError', status: 429 }
    })
    public async verifyLoginCode(
        @Body() body: LoginCodeVerifyDto,
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response
    ): Promise<LoginResponse> {
        const result: SocialLoginResult = await this.emailLogin.verifyCode(body.email, body.code, this.meta(req), {
            inviteToken: body.inviteToken,
            offerToken: body.offerToken
        });
        return this.respond(result, res);
    }

    @Post('refresh')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Rotate the refresh token and issue a new access token',
        description:
            'Reads the rt_refresh cookie. Rotation is single-use: a new session is issued in the same family and the previous one ' +
            'is marked as replaced. Presenting an already-rotated token revokes the entire session family.'
    })
    @ApiZodResponse({ status: 200, description: 'New access token — new refresh cookie set', schema: sessionResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing, expired, revoked or reused refresh token (identity.invalid_refresh)',
        example: { type: 'identity.invalid_refresh', title: 'InvalidRefreshTokenError', status: 401 }
    })
    public async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SessionResponse> {
        const tokens: AuthTokens = await this.session.refresh(this.refreshCookie.read(req), this.meta(req));
        this.refreshCookie.write(res, tokens.refreshToken);
        return { outcome: 'authenticated', accessToken: tokens.accessToken, user: tokens.user };
    }

    @Post('logout')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({
        summary: 'Revoke the current session',
        description:
            'Revokes the session behind the rt_refresh cookie and clears it. Idempotent: a missing or unknown cookie also answers 204.'
    })
    public async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
        await this.session.logout(this.refreshCookie.read(req));
        this.refreshCookie.clear(res);
    }

    @Get('me')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Current session identity',
        description: 'Returns the user, company, effective locale and sign-in provider of the presented access token.'
    })
    @ApiZodResponse({ status: 200, description: 'Authenticated identity', schema: meResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    public async me(): Promise<SessionProfile> {
        return this.profile.current();
    }

    @Patch('me/preferences')
    @UseGuards(JwtAuthGuard, RolesGuard)
    @RequiresRole('viewer')
    @ApiBearerAuth()
    @ApiOperation({
        summary: 'Save the preferences of the signed-in person',
        description:
            'Today only the personal locale. Null goes back to following the company locale. The effective locale carried by the ' +
            'access token changes at the next refresh.'
    })
    @ApiZodBody(updatePreferencesSchema)
    @ApiZodResponse({ status: 200, description: 'Identity with the saved preferences', schema: meResponseSchema })
    @ApiProblemResponse({
        status: 401,
        description: 'Missing or invalid access token (identity.unauthorized)',
        example: { type: 'identity.unauthorized', title: 'UnauthorizedError', status: 401 }
    })
    @ApiProblemResponse({
        status: 400,
        description: 'Invalid payload (zod validation details in meta.errors)',
        example: { type: 'validation_failed', title: 'ZodValidationException', status: 400 }
    })
    public async updatePreferences(@Body() body: UpdatePreferencesDto): Promise<SessionProfile> {
        return this.profile.updatePreferences(body);
    }

    private async signIn(
        provider: LoginProvider,
        credential: string,
        tokens: { readonly invite: string | undefined; readonly offer: string | undefined },
        req: Request,
        res: Response
    ): Promise<LoginResponse> {
        return this.respond(await this.socialLogin.login(provider, credential, this.meta(req), tokens.invite, tokens.offer), res);
    }

    private respond(result: SocialLoginResult, res: Response): LoginResponse {
        this.refreshCookie.write(res, result.tokens.refreshToken);
        return {
            outcome: 'authenticated',
            accessToken: result.tokens.accessToken,
            user: result.tokens.user,
            isNewAccount: result.isNewAccount,
            joinedAccount: result.joinedAccount,
            offer: result.offer
        };
    }

    private meta(req: Request): RequestMeta {
        return { ip: clientIp(req), userAgent: req.headers['user-agent'] };
    }
}
