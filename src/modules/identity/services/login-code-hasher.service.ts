import { Injectable } from '@nestjs/common';
import { HmacPort } from '../../../core/crypto/hmac.port';
import { normalizeEmail } from '../domain/invite-rules';

@Injectable()
export class LoginCodeHasher {
    public constructor(private readonly hmac: HmacPort) {}

    public emailHashOf(email: string): string {
        return this.hmac.sha256Hex(`login-code-email:${normalizeEmail(email)}`);
    }

    public codeHashOf(emailHash: string, code: string): string {
        return this.hmac.sha256Hex(`login-code:${emailHash}:${code}`);
    }
}
