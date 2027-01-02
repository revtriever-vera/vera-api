import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { APP_LOCALES } from '../../../shared/i18n/locale';
import { LOGIN_AUDIENCES, LOGIN_PROVIDERS, USER_ROLES } from '../domain/identity.types';

export const authUserSchema = z.object({
    id: z.string().uuid().describe('User id'),
    name: z.string().describe('User display name'),
    email: z.string().describe('User email'),
    role: z.nativeEnum(USER_ROLES).describe('`owner` runs the company, `editor` changes its data, `viewer` only reads'),
    companyId: z.string().uuid().describe('Company the user belongs to')
});

export const sessionResponseSchema = z.object({
    outcome: z.literal('authenticated').describe('The refresh token was valid and the session was rotated'),
    accessToken: z.string().describe('JWT access token (~10 min TTL) — send as Authorization: Bearer'),
    user: authUserSchema
});

export const loginResponseSchema = sessionResponseSchema.extend({
    outcome: z.literal('authenticated').describe('The provider credential was verified and a session was issued'),
    isNewAccount: z.boolean().describe('True when this login created the company and the user'),
    joinedAccount: z.boolean().describe('True when this login entered an account through an invite (no company was created)'),
    offer: z
        .object({
            redeemed: z.boolean().describe('True when the signup link was redeemed by this login'),
            reason: z
                .string()
                .nullable()
                .describe('Error code of the refusal (for example signup_links.account_not_eligible); null when redeemed')
        })
        .nullable()
        .describe(
            'Result of the `offerToken` sent with the login; null when no token was sent, the login joined an account by invite or the deployment is self-hosted'
        )
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;

const offerTokenSchema = z
    .string()
    .min(16)
    .max(128)
    .optional()
    .describe('Token of a signup link (from /entrar?oferta=). A refusal does not fail the login: it comes back in `offer.reason`');

const inviteTokenSchema = z.string().min(20).max(200).optional().describe('Token of the invite link, to enter the account that invited');

export const googleLoginSchema = z
    .object({
        idToken: z.string().min(20).describe('Google Identity Services ID token (JWT)'),
        inviteToken: inviteTokenSchema,
        offerToken: offerTokenSchema,
        audience: z
            .nativeEnum(LOGIN_AUDIENCES)
            .optional()
            .describe('`app` (default) is the app of the accounts; `admin` is the platform admin, only for people of the platform company')
    })
    .strict();

export class GoogleLoginDto extends createZodDto(googleLoginSchema) {}

export const facebookLoginSchema = z
    .object({
        accessToken: z.string().min(20).describe('Facebook JS SDK user access token'),
        inviteToken: inviteTokenSchema,
        offerToken: offerTokenSchema
    })
    .strict();

export class FacebookLoginDto extends createZodDto(facebookLoginSchema) {}

const loginEmailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .email()
    .describe('Email that receives the sign-in code; compared in lowercase, without surrounding spaces');

export const loginCodeRequestSchema = z
    .object({
        email: loginEmailSchema
    })
    .strict();

export class LoginCodeRequestDto extends createZodDto(loginCodeRequestSchema) {}

export const loginCodeSentSchema = z.object({
    resendAfterSeconds: z.number().int().describe('Seconds before another code can be requested for this email'),
    expiresInSeconds: z.number().int().describe('Seconds the code stays valid')
});

export type LoginCodeSent = z.infer<typeof loginCodeSentSchema>;

export const loginCodeVerifySchema = z
    .object({
        email: loginEmailSchema,
        code: z
            .string()
            .trim()
            .regex(/^\d{6}$/)
            .describe('The 6-digit code sent to the email'),
        inviteToken: inviteTokenSchema,
        offerToken: offerTokenSchema
    })
    .strict();

export class LoginCodeVerifyDto extends createZodDto(loginCodeVerifySchema) {}

export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const accountModulesSchema = z.object({
    portfolio: z.boolean().describe('Investments module (portfolio, allocation, imports of B3 and exchanges) is shown to the account'),
    spending: z.boolean().describe('Spending module (transactions, categories, budgets, bank statements) is shown to the account')
});

export const meResponseSchema = z.object({
    userId: z.string().uuid().describe('Authenticated user id'),
    companyId: z.string().uuid().describe('Tenant of the current session'),
    name: z.string().describe('User display name'),
    email: z.string().describe('User email'),
    role: z.nativeEnum(USER_ROLES).describe('Role inside the company: `owner`, `editor` or `viewer`'),
    locale: z.enum(APP_LOCALES).describe('Effective locale: the personal preference when set, otherwise the company locale'),
    preferredLocale: z.enum(APP_LOCALES).nullable().describe('Personal locale preference; null follows the company locale'),
    loginProvider: z.nativeEnum(LOGIN_PROVIDERS).describe('Provider the current session signed in with'),
    companyName: z.string().describe('Name of the current tenant'),
    newVeraEnabled: z.boolean().describe('Whether to show the new Vera screen, with the product default already applied'),
    modules: accountModulesSchema.describe('Modules the account chose to use; a disabled module is only hidden, its data stays')
});

export const updatePreferencesSchema = z
    .object({
        locale: z.enum(APP_LOCALES).nullable().optional().describe('Personal locale preference; null follows the company locale')
    })
    .strict();

export class UpdatePreferencesDto extends createZodDto(updatePreferencesSchema) {}
