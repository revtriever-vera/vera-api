import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { LoginCodesRepository } from '../repositories/login-codes.repository';
import { LoginCode } from './identity.types';
import {
    checkAfterFailure,
    cooldownBoundary,
    isLoginCodeUsable,
    LOGIN_CODE_CHECKS,
    LoginCodeCheck,
    loginCodeExpiry,
    sameLoginCodeHash
} from './login-code-rules';

@Injectable()
export class LoginCodeDomain {
    public constructor(private readonly codes: LoginCodesRepository) {}

    public async findByEmailHash(emailHash: string): Promise<LoginCode | null> {
        return this.codes.findByEmailHash(emailHash);
    }

    public async issue(emailHash: string, codeHash: string, now: Date): Promise<boolean> {
        return this.codes.issueUnlessCoolingDown(
            { id: IdUtil.newId(), emailHash, codeHash, issuedAt: now, expiresAt: loginCodeExpiry(now) },
            cooldownBoundary(now)
        );
    }

    public async check(emailHash: string, codeHash: string, now: Date): Promise<LoginCodeCheck> {
        const locked: LoginCode | null = await this.codes.lockByEmailHash(emailHash);
        if (locked === null || !isLoginCodeUsable(locked, now)) {
            return LOGIN_CODE_CHECKS.spent;
        }
        if (sameLoginCodeHash(locked.codeHash, codeHash)) {
            return (await this.codes.consume(locked)) ? LOGIN_CODE_CHECKS.accepted : LOGIN_CODE_CHECKS.spent;
        }
        return checkAfterFailure(await this.codes.countFailure(locked, now));
    }

    public async purgeExpired(now: Date): Promise<number> {
        return this.codes.deleteExpired(now);
    }

    public async eraseForEmailHashes(emailHashes: readonly string[]): Promise<number> {
        return this.codes.eraseByEmailHashes(emailHashes);
    }
}
