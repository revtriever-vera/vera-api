import { Injectable } from '@nestjs/common';
import { InboxAddressesRepository } from '../repositories/inbox-addresses.repository';
import { InboxAddress } from './spending-inbox.types';

export interface AddressSecret {
    readonly seed: string;
    readonly codeHash: string;
}

@Injectable()
export class InboxAddressDomain {
    public constructor(private readonly addresses: InboxAddressesRepository) {}

    public async findOfCompany(): Promise<InboxAddress | null> {
        return this.addresses.findOfCompany();
    }

    public async ensure(secret: AddressSecret): Promise<InboxAddress> {
        const existing: InboxAddress | null = await this.addresses.findOfCompany();
        if (existing !== null) {
            return existing;
        }
        const created: InboxAddress | null = await this.addresses.createIfMissing(secret);
        return created ?? (await this.requireOfCompany());
    }

    public async replaceSecret(secret: AddressSecret, now: Date): Promise<InboxAddress> {
        return (await this.addresses.replaceSecret(secret, now)) ?? (await this.ensure(secret));
    }

    public async setEnabled(enabled: boolean, now: Date): Promise<InboxAddress | null> {
        return this.addresses.setEnabled(enabled, now);
    }

    public async findByCodeHashAcrossTenants(codeHash: string): Promise<InboxAddress | null> {
        return this.addresses.findByCodeHashAcrossTenants(codeHash);
    }

    private async requireOfCompany(): Promise<InboxAddress> {
        const found: InboxAddress | null = await this.addresses.findOfCompany();
        if (found === null) {
            throw new Error('inbox address vanished right after being created');
        }
        return found;
    }
}
