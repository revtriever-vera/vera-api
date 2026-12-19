import { randomInt, timingSafeEqual } from 'node:crypto';
import { LoginCode } from './identity.types';

export const LOGIN_CODE_DIGITS: number = 6;
export const LOGIN_CODE_TTL_SECONDS: number = 10 * 60;
export const LOGIN_CODE_MAX_ATTEMPTS: number = 5;
export const LOGIN_CODE_COOLDOWN_SECONDS: number = 60;

const MS_PER_SECOND: number = 1000;
const CODE_SPACE: number = 10 ** LOGIN_CODE_DIGITS;

export const LOGIN_CODE_CHECKS: { readonly accepted: 'accepted'; readonly invalid: 'invalid'; readonly spent: 'spent' } = {
    accepted: 'accepted',
    invalid: 'invalid',
    spent: 'spent'
} as const;

export type LoginCodeCheck = (typeof LOGIN_CODE_CHECKS)[keyof typeof LOGIN_CODE_CHECKS];

export function generateLoginCode(): string {
    return String(randomInt(CODE_SPACE)).padStart(LOGIN_CODE_DIGITS, '0');
}

export function loginCodeExpiry(now: Date): Date {
    return new Date(now.getTime() + LOGIN_CODE_TTL_SECONDS * MS_PER_SECOND);
}

export function cooldownBoundary(now: Date): Date {
    return new Date(now.getTime() - LOGIN_CODE_COOLDOWN_SECONDS * MS_PER_SECOND);
}

export function cooldownLeftSeconds(code: Pick<LoginCode, 'issuedAt'>, now: Date): number {
    const endsAt: number = new Date(code.issuedAt).getTime() + LOGIN_CODE_COOLDOWN_SECONDS * MS_PER_SECOND;
    return Math.max(0, Math.ceil((endsAt - now.getTime()) / MS_PER_SECOND));
}

export function isLoginCodeUsable(code: Pick<LoginCode, 'attempts' | 'expiresAt'>, now: Date): boolean {
    return code.attempts < LOGIN_CODE_MAX_ATTEMPTS && new Date(code.expiresAt).getTime() > now.getTime();
}

export function sameLoginCodeHash(stored: string, candidate: string): boolean {
    const left: Buffer = Buffer.from(stored, 'hex');
    const right: Buffer = Buffer.from(candidate, 'hex');
    return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

export function checkAfterFailure(attempts: number): LoginCodeCheck {
    return attempts >= LOGIN_CODE_MAX_ATTEMPTS ? LOGIN_CODE_CHECKS.spent : LOGIN_CODE_CHECKS.invalid;
}

export const LOGIN_CODE_OUTCOMES: {
    readonly sent: 'sent';
    readonly cooldown: 'cooldown';
    readonly accepted: 'accepted';
    readonly invalid: 'invalid';
    readonly spent: 'spent';
} = {
    sent: 'sent',
    cooldown: 'cooldown',
    accepted: 'accepted',
    invalid: 'invalid',
    spent: 'spent'
} as const;

export type LoginCodeOutcome = (typeof LOGIN_CODE_OUTCOMES)[keyof typeof LOGIN_CODE_OUTCOMES];
