import { Injectable } from '@nestjs/common';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { ITEMS_LIST_LIMIT, ItemWithAttachments } from '../domain/spending-inbox.types';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { InboxItemList } from '../validation/spending-inbox.schemas';

@Injectable()
export class InboxItemsApplication {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly mapper: InboxViewMapper,
        private readonly logs: SpendingInboxLogService
    ) {}

    public async list(): Promise<InboxItemList> {
        const open: ItemWithAttachments[] = await this.items.listOpen(new Date(), ITEMS_LIST_LIMIT);
        return { items: open.map((entry: ItemWithAttachments) => this.mapper.item(entry)) };
    }

    public async expire(itemId: string): Promise<void> {
        this.logs.expired(itemId, await this.items.removeExpiredUnconfirmed(itemId, new Date()));
    }
}
