import { Injectable } from '@nestjs/common';
import { TooManyAttemptsError } from '../../../core/throttle/throttle.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { ModelConfirmationRequiredError } from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { itemStatusOf } from '../domain/inbox-item-status';
import {
    InboxAttachment,
    InboxItem,
    ITEM_STATUSES,
    ItemStatusChange,
    LIMIT_REASONS,
    PERMISSION_REASONS,
    PermissionReason,
    READABLE_STATUSES,
    READ_TRIGGERS,
    ReadTrigger
} from '../domain/spending-inbox.types';
import { InboxFileReader } from './inbox-file-reader.service';
import { InboxModelGate } from './inbox-model-gate.service';
import { InboxModelReader } from './inbox-model-reader.service';
import { SpendingInboxLogService } from './spending-inbox-log.service';
import { SpendingInboxMetricsService } from './spending-inbox-metrics.service';

const CONSENT_REVOKED: ItemStatusChange = { status: ITEM_STATUSES.needsPermission, reason: PERMISSION_REASONS.aiConsentMissing };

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
export class InboxItemReading {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly files: InboxFileReader,
        private readonly gate: InboxModelGate,
        private readonly models: InboxModelReader,
        private readonly logs: SpendingInboxLogService,
        private readonly metrics: SpendingInboxMetricsService
    ) {}

    public async hasAnythingToRead(itemId: string): Promise<boolean> {
        return (await this.files.hasPending(itemId)) || (await this.models.hasPending(itemId));
    }

    public async onArrival(item: InboxItem, now: Date): Promise<InboxItem> {
        await this.files.read(item, now);
        if (!(await this.models.hasPending(item.id))) {
            return this.settle(item, null, READ_TRIGGERS.arrival, now);
        }
        const refusal: PermissionReason | null = await this.gate.refusal();
        if (refusal !== null) {
            return this.settleModel(item, { status: ITEM_STATUSES.needsPermission, reason: refusal }, READ_TRIGGERS.arrival, now);
        }
        return this.readModels(item, READ_TRIGGERS.arrival, now);
    }

    public async byPerson(item: InboxItem, now: Date): Promise<InboxItem> {
        await this.files.read(item, now);
        if (!(await this.models.hasPending(item.id))) {
            return this.settle(item, null, READ_TRIGGERS.person, now);
        }
        const refusal: PermissionReason | null = await this.gate.refusal();
        if (refusal !== null) {
            return this.settleModel(item, { status: ITEM_STATUSES.needsPermission, reason: refusal }, READ_TRIGGERS.person, now);
        }
        return this.readModels(item, READ_TRIGGERS.person, now);
    }

    private async readModels(item: InboxItem, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        try {
            return await this.settleModel(item, await this.models.read(item, now), trigger, now);
        } catch (error: unknown) {
            if (error instanceof ModelConfirmationRequiredError) {
                return this.observeModelRead(await this.record(item, CONSENT_REVOKED, trigger, now), trigger);
            }
            const limit: ItemStatusChange | null = limitOf(error);
            if (limit === null) {
                throw error;
            }
            const settled: InboxItem = await this.settleModel(item, limit, trigger, now);
            if (trigger === READ_TRIGGERS.person) {
                throw error;
            }
            return settled;
        }
    }

    private async settleModel(item: InboxItem, blocked: ItemStatusChange | null, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        return this.observeModelRead(await this.settle(item, blocked, trigger, now), trigger);
    }

    private observeModelRead(settled: InboxItem, trigger: ReadTrigger): InboxItem {
        this.logs.modelRead({ itemId: settled.id, trigger, status: settled.status, reason: settled.statusReason });
        this.metrics.modelRead(trigger, settled.status, settled.statusReason);
        return settled;
    }

    private async settle(item: InboxItem, blocked: ItemStatusChange | null, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        const attachments: InboxAttachment[] = await this.items.attachmentsOf(item.id);
        const change: ItemStatusChange = itemStatusOf(attachments, blocked, item.attachmentsDiscarded);
        return this.record(item, change, trigger, now);
    }

    private async record(item: InboxItem, change: ItemStatusChange, trigger: ReadTrigger, now: Date): Promise<InboxItem> {
        const changed: InboxItem | null = await this.items.changeStatus(item.id, change, READABLE_STATUSES, now);
        this.logs.itemSettled({ itemId: item.id, trigger, status: change.status, reason: change.reason });
        this.metrics.itemSettled(trigger, change.status, change.reason);
        return changed ?? item;
    }
}
