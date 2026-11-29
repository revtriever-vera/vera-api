import { Injectable } from '@nestjs/common';
import { TransactionRemovalService } from '../services/transaction-removal.service';
import { RecategorizedView, RecategorizePayload, TransactionRecategorizeService } from '../services/transaction-recategorize.service';

export type { RecategorizedView, RecategorizePayload, RuleSummary } from '../services/transaction-recategorize.service';

@Injectable()
export class TransactionWriteApplication {
    public constructor(
        private readonly recategorization: TransactionRecategorizeService,
        private readonly removal: TransactionRemovalService
    ) {}

    public async recategorize(id: string, payload: RecategorizePayload): Promise<RecategorizedView> {
        return this.recategorization.recategorize(id, payload);
    }

    public async removeManual(id: string): Promise<void> {
        await this.removal.removeManual(id);
    }
}
