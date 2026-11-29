import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { InboxSenderDomain } from '../domain/inbox-sender.domain';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import { InboxSender } from '../domain/spending-inbox.types';
import { InboxAddressService } from './inbox-address.service';

export const SPENDING_INBOX_EXPORT_AREA: string = 'spending_inbox';

const PAGE: number = 200;

export interface SpendingInboxExport {
    readonly address: { readonly address: string | null; readonly enabled: boolean } | null;
    readonly acceptedSenders: readonly { readonly email: string; readonly acceptedAt: string }[];
    readonly readAttachmentsWithModel: boolean;
}

@Injectable()
export class SpendingInboxAccountExporter extends AccountDataExporterPort {
    public readonly area: string = SPENDING_INBOX_EXPORT_AREA;

    public constructor(
        private readonly addresses: InboxAddressService,
        private readonly senders: InboxSenderDomain,
        private readonly settings: InboxSettingsDomain
    ) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<SpendingInboxExport> {
        const accepted: SpendingInboxExport['acceptedSenders'][number][] = [];
        let page: InboxSender[] = await this.senders.listAll(0, PAGE);
        while (page.length > 0) {
            accepted.push(...page.map((sender: InboxSender) => ({ email: sender.email, acceptedAt: sender.createdAt.toISOString() })));
            page = page.length < PAGE ? [] : await this.senders.listAll(accepted.length, PAGE);
        }
        return {
            address: await this.addresses.exportedAddress(),
            acceptedSenders: accepted,
            readAttachmentsWithModel: await this.settings.readsAttachmentsWithModel()
        };
    }
}
