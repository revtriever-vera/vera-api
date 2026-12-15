import { Injectable } from '@nestjs/common';
import { Transaction, TransactionView } from '../domain/transactions.types';
import { ManualExpenseService } from '../services/manual-expense.service';
import { TransactionRemovalService } from '../services/transaction-removal.service';
import { TransactionViewService } from '../services/transaction-view.service';
import { CreateManualExpenseInput } from '../validation/manual-expense.schemas';
import {
    GroupCategorizedView,
    GroupCategorizePayload,
    RecategorizedView,
    RecategorizePayload,
    TransactionRecategorizeService
} from '../services/transaction-recategorize.service';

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
        private readonly removal: TransactionRemovalService,
        private readonly manual: ManualExpenseService,
        private readonly views: TransactionViewService
    ) {}

    public async createManual(input: CreateManualExpenseInput): Promise<TransactionView> {
        const created: Transaction = await this.manual.create(input);
        const [view] = await this.views.of([created]);
        return view as TransactionView;
    }

    public async recategorize(id: string, payload: RecategorizePayload): Promise<RecategorizedView> {
        return this.recategorization.recategorize(id, payload);
    }

    public async categorizeGroup(payload: GroupCategorizePayload): Promise<GroupCategorizedView> {
        return this.recategorization.categorizeGroup(payload);
    }

    public async removeManual(id: string): Promise<void> {
        await this.removal.removeManual(id);
    }
}
