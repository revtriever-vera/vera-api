import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { HmacPort } from '../../../core/crypto/hmac.port';
import { AddressSecret } from '../domain/inbox-address.domain';
import { codeFromHex } from '../domain/inbox-code';

const SEED_BYTES: number = 16;
const CODE_PURPOSE: string = 'spending-inbox:code';
const LOOKUP_PURPOSE: string = 'spending-inbox:lookup';

@Injectable()
export class InboxCodeVault {
    public constructor(private readonly hmac: HmacPort) {}

    public newSecret(): AddressSecret {
        const seed: string = randomBytes(SEED_BYTES).toString('hex');
        return { seed, codeHash: this.hashOf(this.codeOf(seed)) };
    }

    public codeOf(seed: string): string {
        return codeFromHex(this.hmac.sha256Hex(`${CODE_PURPOSE}:${seed}`));
    }

    public hashOf(code: string): string {
        return this.hmac.sha256Hex(`${LOOKUP_PURPOSE}:${code}`);
    }
}
