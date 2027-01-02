import { Injectable } from '@nestjs/common';
import { TransactionRemovalService } from '../services/transaction-removal.service';
import {
    RevertedRecategorizeView,
    RevertRecategorizePayload,
    TransactionRecategorizeRevertService
} from '../services/transaction-recategorize-revert.service';
import {
    GroupCategorizedView,
    GroupCategorizePayload,
    RecategorizedView,
    RecategorizePayload,
    TransactionRecategorizeService
} from '../services/transaction-recategorize.service';

export type { RevertedRecategorizeView, RevertRecategorizePayload } from '../services/transaction-recategorize-revert.service';
export type {
    GroupCategorizedView,
    GroupCategorizePayload,
    RecategorizedView,
    RecategorizePayload,
    RuleSummary
} from '../services/transaction-recategorize.service';

@Injectable()
export class TransactionWriteApplication {
    public constructor(
        private readonly recategorization: TransactionRecategorizeService,
        private readonly recategorizeRevert: TransactionRecategorizeRevertService,
        private readonly removal: TransactionRemovalService
    ) {}

    public async recategorize(id: string, payload: RecategorizePayload): Promise<RecategorizedView> {
        return this.recategorization.recategorize(id, payload);
    }

    public async revertRecategorize(id: string, payload: RevertRecategorizePayload): Promise<RevertedRecategorizeView> {
        return this.recategorizeRevert.revert(id, payload);
    }

    public async categorizeGroup(payload: GroupCategorizePayload): Promise<GroupCategorizedView> {
        return this.recategorization.categorizeGroup(payload);
    }

    public async removeManual(id: string): Promise<void> {
        await this.removal.removeManual(id);
    }
}
