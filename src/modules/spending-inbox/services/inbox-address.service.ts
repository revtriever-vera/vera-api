import { Injectable } from '@nestjs/common';
import { InboxAddressDomain } from '../domain/inbox-address.domain';
import { addressOf, codeOfRecipient } from '../domain/inbox-code';
import { InboxAddress, InboxAddressView } from '../domain/spending-inbox.types';
import { InboxAvailability } from './inbox-availability.service';
import { InboxCodeVault } from './inbox-code-vault.service';

@Injectable()
export class InboxAddressService {
    public constructor(
        private readonly addresses: InboxAddressDomain,
        private readonly vault: InboxCodeVault,
        private readonly availability: InboxAvailability
    ) {}

    public async view(): Promise<InboxAddressView> {
        const domain: string = this.availability.require().domain;
        return this.viewOf(await this.addresses.ensure(this.vault.newSecret()), domain);
    }

    public async rotate(now: Date): Promise<InboxAddressView> {
        const domain: string = this.availability.require().domain;
        await this.addresses.ensure(this.vault.newSecret());
        return this.viewOf(await this.addresses.replaceSecret(this.vault.newSecret(), now), domain);
    }

    public async setEnabled(enabled: boolean, now: Date): Promise<InboxAddressView> {
        const domain: string = this.availability.require().domain;
        await this.addresses.ensure(this.vault.newSecret());
        const updated: InboxAddress | null = await this.addresses.setEnabled(enabled, now);
        return this.viewOf(updated ?? (await this.addresses.ensure(this.vault.newSecret())), domain);
    }

    public async resolve(recipient: string, domain: string): Promise<InboxAddress | null> {
        const code: string | null = codeOfRecipient(recipient, domain);
        return code === null ? null : this.addresses.findByCodeHashAcrossTenants(this.vault.hashOf(code));
    }

    public async exportedAddress(): Promise<{ readonly address: string | null; readonly enabled: boolean } | null> {
        const found: InboxAddress | null = await this.addresses.findOfCompany();
        if (found === null) {
            return null;
        }
        const domain: string | null = this.availability.domainOrNull();
        return { address: domain === null ? null : addressOf(this.vault.codeOf(found.seed), domain), enabled: found.enabled };
    }

    private viewOf(address: InboxAddress, domain: string): InboxAddressView {
        return {
            address: addressOf(this.vault.codeOf(address.seed), domain),
            enabled: address.enabled,
            createdAt: address.createdAt,
            rotatedAt: address.rotatedAt
        };
    }
}
