import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { TooManyAttemptsError } from '../../../core/throttle/throttle.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import { InboxItemNotFoundError, InboxNothingToReadError, InboxSenderNotAcceptedError } from '../domain/spending-inbox.errors';
import {
    InboxItem,
    ITEM_STATUSES,
    ITEMS_LIST_LIMIT,
    ItemStatusChange,
    ItemWithAttachments,
    LIMIT_REASONS,
    PermissionReason,
    READ_TRIGGERS,
    ReadTrigger,
    SENDER_STATUSES,
    UNCONFIRMED_STATUSES
} from '../domain/spending-inbox.types';
import { InboxModelGate } from '../services/inbox-model-gate.service';
import { InboxModelReader } from '../services/inbox-model-reader.service';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { SpendingInboxMetricsService } from '../services/spending-inbox-metrics.service';
import { InboxItemList, InboxItemView, InboxSettingsView } from '../validation/spending-inbox.schemas';

function limitOf(error: unknown): ItemStatusChange | null {
    if (error instanceof CapReachedError) {
        return { status: ITEM_STATUSES.capReached, reason: LIMIT_REASONS.monthlyCap };
    }
    if (error instanceof TooManyAttemptsError) {
        return { status: ITEM_STATUSES.capReached, reason: LIMIT_REASONS.hourlyLimit };
    }
    return null;
}

@Injectable()
export class InboxItemsApplication {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly settingsDomain: InboxSettingsDomain,
        private readonly gate: InboxModelGate,
        private readonly reader: InboxModelReader,
        private readonly context: AppContext,
        private readonly mapper: InboxViewMapper,
        private readonly logs: SpendingInboxLogService,
        private readonly metrics: SpendingInboxMetricsService
    ) {}

    public async list(): Promise<InboxItemList> {
        const open: ItemWithAttachments[] = await this.items.listOpen(new Date(), ITEMS_LIST_LIMIT);
        return { items: open.map((entry: ItemWithAttachments) => this.mapper.item(entry)) };
    }

    public async expire(itemId: string): Promise<void> {
        this.logs.expired(itemId, await this.items.removeExpiredUnconfirmed(itemId, new Date()));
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
        const skip: string | null = await this.arrivalSkipOf(item, now);
        if (item === null || skip !== null) {
            this.logs.readSkipped(itemId, skip ?? 'missing');
            return;
        }
        const refusal: PermissionReason | null = await this.gate.refusalFor(READ_TRIGGERS.arrival);
        if (refusal !== null) {
            await this.settle(item, { status: ITEM_STATUSES.needsPermission, reason: refusal }, READ_TRIGGERS.arrival, now);
            return;
        }
        await this.readWithLimits(item, READ_TRIGGERS.arrival, now);
    }

    public async read(itemId: string): Promise<InboxItemView> {
        const now: Date = new Date();
        const item: InboxItem = await this.openItem(itemId, now);
        if (item.senderStatus !== SENDER_STATUSES.known) {
            throw new InboxSenderNotAcceptedError();
        }
        if (!(await this.reader.hasModelAttachments(item.id))) {
            throw new InboxNothingToReadError();
        }
        if (item.status === ITEM_STATUSES.ready) {
            return this.mapper.item(await this.items.withAttachments(item));
        }
        const settled: InboxItem = await this.readWithLimits(item, READ_TRIGGERS.person, now);
        return this.mapper.item(await this.items.withAttachments(settled));
    }

    private async arrivalSkipOf(item: InboxItem | null, now: Date): Promise<string | null> {
        if (item === null || item.expiresAt.getTime() <= now.getTime()) {
            return 'missing';
        }
        if (item.status !== ITEM_STATUSES.received) {
            return 'already_handled';
        }
        if (item.senderStatus !== SENDER_STATUSES.known) {
            return 'new_sender';
        }
        return (await this.reader.hasModelAttachments(item.id)) ? null : 'no_model_attachment';
    }

    private async openItem(itemId: string, now: Date): Promise<InboxItem> {
        const item: InboxItem | null = await this.items.findById(itemId);
        if (item === null || item.expiresAt.getTime() <= now.getTime()) {
            throw new InboxItemNotFoundError();
        }
        return item;
    }

    private async readWithLimits(item: InboxItem, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        try {
            return await this.settle(item, await this.reader.read(item, now), trigger, now);
        } catch (error: unknown) {
            const limit: ItemStatusChange | null = limitOf(error);
            if (limit === null) {
                throw error;
            }
            await this.settle(item, limit, trigger, now);
            if (trigger === READ_TRIGGERS.person) {
                throw error;
            }
            return item;
        }
    }

    private async settle(item: InboxItem, change: ItemStatusChange, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        const changed: InboxItem | null = await this.items.changeStatus(item.id, change, UNCONFIRMED_STATUSES, now);
        this.logs.modelRead({ itemId: item.id, trigger, status: change.status, reason: change.reason });
        this.metrics.modelRead(trigger, change.status, change.reason);
        return changed ?? item;
    }
}
