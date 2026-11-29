import { Injectable } from '@nestjs/common';
import { InboxAddressView } from '../domain/spending-inbox.types';
import { InboxAddressService } from '../services/inbox-address.service';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { AddressView } from '../validation/spending-inbox.schemas';

@Injectable()
export class InboxAddressApplication {
    public constructor(
        private readonly addresses: InboxAddressService,
        private readonly mapper: InboxViewMapper,
        private readonly logs: SpendingInboxLogService
    ) {}

    public async view(): Promise<AddressView> {
        return this.mapper.address(await this.addresses.view());
    }

    public async rotate(): Promise<AddressView> {
        const view: InboxAddressView = await this.addresses.rotate(new Date());
        this.logs.addressChanged('rotated');
        return this.mapper.address(view);
    }

    public async setEnabled(enabled: boolean): Promise<AddressView> {
        const view: InboxAddressView = await this.addresses.setEnabled(enabled, new Date());
        this.logs.addressChanged(enabled ? 'enabled' : 'disabled');
        return this.mapper.address(view);
    }
}
