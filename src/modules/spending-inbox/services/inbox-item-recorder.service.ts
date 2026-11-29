import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { NewItemInput, StoredItem } from '../domain/spending-inbox.types';

const MS_PER_DAY: number = 86_400_000;

@Injectable()
export class InboxItemRecorder {
    public constructor(
        private readonly items: InboxItemDomain,
        @Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>
    ) {}

    @UsingTransaction()
    public async record(input: Omit<NewItemInput, 'expiresAt'>, now: Date): Promise<StoredItem> {
        return this.items.create({ ...input, expiresAt: new Date(now.getTime() + this.config.INBOX_RETENTION_DAYS * MS_PER_DAY) });
    }
}
