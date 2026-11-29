import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxSenderDomain } from '../domain/inbox-sender.domain';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import {
    InboxItemAlreadyConfirmedError,
    InboxItemNotFoundError,
    InboxItemNotReadyError,
    InboxNothingToReadError,
    InboxSenderNotAcceptableError,
    InboxSenderNotAcceptedError,
    InboxSenderNotFoundError
} from '../domain/spending-inbox.errors';
import {
    AcceptedSender,
    ConfirmedImport,
    ConfirmedItem,
    ConfirmTarget,
    InboxItem,
    InboxSender,
    ITEM_STATUSES,
    ITEMS_LIST_LIMIT,
    ItemWithAttachments,
    SENDER_STATUSES
} from '../domain/spending-inbox.types';
import { InboxItemReading } from '../services/inbox-item-reading.service';
import { InboxReview } from '../services/inbox-review.service';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import {
    ConfirmResult,
    InboxItemList,
    InboxItemView,
    InboxSenderList,
    InboxSettingsView,
    PendingCount
} from '../validation/spending-inbox.schemas';

const SENDERS_LIST_LIMIT: number = 200;

function insertedOf(imports: readonly ConfirmedImport[]): number {
    return imports.reduce((total: number, entry: ConfirmedImport): number => total + entry.inserted, 0);
}

@Injectable()
export class InboxItemsApplication {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly settingsDomain: InboxSettingsDomain,
        private readonly senders: InboxSenderDomain,
        private readonly reading: InboxItemReading,
        private readonly review: InboxReview,
        private readonly context: AppContext,
        private readonly mapper: InboxViewMapper,
        private readonly logs: SpendingInboxLogService
    ) {}

    public async list(): Promise<InboxItemList> {
        const open: ItemWithAttachments[] = await this.items.listOpen(new Date(), ITEMS_LIST_LIMIT);
        return { items: open.map((entry: ItemWithAttachments) => this.mapper.item(entry)) };
    }

    public async pendingCount(): Promise<PendingCount> {
        return { count: await this.items.countPending(new Date()) };
    }

    public async expire(itemId: string): Promise<void> {
        this.logs.expired(itemId, await this.items.removeExpired(itemId, new Date()));
    }

    public async settings(): Promise<InboxSettingsView> {
        return this.mapper.settings(await this.settingsDomain.current());
    }

    public async updateSettings(readAttachmentsWithModel: boolean): Promise<InboxSettingsView> {
        const saved: InboxSettingsView = this.mapper.settings(
            await this.settingsDomain.save({
                readAttachmentsWithModel,
                updatedByUserId: this.context.getOrNull()?.userId ?? null,
                now: new Date()
            })
        );
        this.logs.settingsChanged(readAttachmentsWithModel);
        return saved;
    }

    public async readOnArrival(itemId: string): Promise<void> {
        const now: Date = new Date();
        const item: InboxItem | null = await this.items.findById(itemId);
        const skip: string | null = arrivalSkipOf(item, now);
        if (item === null || skip !== null) {
            this.logs.readSkipped(itemId, skip ?? 'missing');
            return;
        }
        await this.reading.onArrival(item, now);
    }

    public async read(itemId: string): Promise<InboxItemView> {
        const now: Date = new Date();
        const item: InboxItem = await this.openItem(itemId, now);
        if (item.senderStatus !== SENDER_STATUSES.known) {
            throw new InboxSenderNotAcceptedError();
        }
        if (item.status !== ITEM_STATUSES.confirmed && (await this.reading.hasAnythingToRead(item.id))) {
            return this.viewOf(await this.reading.byPerson(item, now));
        }
        if (item.status === ITEM_STATUSES.ready) {
            return this.viewOf(item);
        }
        throw new InboxNothingToReadError();
    }

    public async confirm(itemId: string, target: ConfirmTarget): Promise<ConfirmResult> {
        const now: Date = new Date();
        const item: InboxItem = await this.openItem(itemId, now);
        if (item.status === ITEM_STATUSES.confirmed) {
            throw new InboxItemAlreadyConfirmedError();
        }
        if (item.status !== ITEM_STATUSES.ready) {
            throw new InboxItemNotReadyError(item.status);
        }
        const confirmed: ConfirmedItem = await this.review.confirm(item, target, now);
        this.logs.reviewed({ itemId, action: 'confirmed', imports: confirmed.imports.length, inserted: insertedOf(confirmed.imports) });
        return { item: await this.viewOf(confirmed.item), imports: [...confirmed.imports] };
    }

    public async discard(itemId: string): Promise<void> {
        await this.openItem(itemId, new Date());
        if (!(await this.items.discard(itemId))) {
            throw new InboxItemNotFoundError();
        }
        this.logs.reviewed({ itemId, action: 'discarded', imports: 0, inserted: 0 });
    }

    public async acceptSender(itemId: string): Promise<InboxItemView> {
        const now: Date = new Date();
        const item: InboxItem = await this.openItem(itemId, now);
        if (item.status !== ITEM_STATUSES.newSender) {
            return this.acceptedAlready(item);
        }
        const accepted: AcceptedSender = await this.review.acceptSender(item, now);
        this.logs.senderChanged('accepted', accepted.released.length);
        return this.viewOf((await this.items.findById(item.id)) ?? item);
    }

    public async senderList(): Promise<InboxSenderList> {
        const senders: InboxSender[] = await this.senders.listAll(0, SENDERS_LIST_LIMIT);
        return { senders: senders.map((sender: InboxSender) => this.mapper.sender(sender)) };
    }

    public async removeSender(senderId: string): Promise<void> {
        if (!(await this.senders.remove(senderId))) {
            throw new InboxSenderNotFoundError();
        }
        this.logs.senderChanged('removed', 0);
    }

    private async acceptedAlready(item: InboxItem): Promise<InboxItemView> {
        if (item.senderStatus !== SENDER_STATUSES.known) {
            throw new InboxSenderNotAcceptableError();
        }
        return this.viewOf(item);
    }

    private async viewOf(item: InboxItem): Promise<InboxItemView> {
        return this.mapper.item(await this.items.withAttachments(item));
    }

    private async openItem(itemId: string, now: Date): Promise<InboxItem> {
        const item: InboxItem | null = await this.items.findById(itemId);
        if (item === null || item.expiresAt.getTime() <= now.getTime()) {
            throw new InboxItemNotFoundError();
        }
        return item;
    }
}

function arrivalSkipOf(item: InboxItem | null, now: Date): string | null {
    if (item === null || item.expiresAt.getTime() <= now.getTime()) {
        return 'missing';
    }
    if (item.status === ITEM_STATUSES.newSender) {
        return 'new_sender';
    }
    return item.status === ITEM_STATUSES.received ? null : 'already_handled';
}
