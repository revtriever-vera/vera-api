import { Injectable } from '@nestjs/common';
import { ZodTypeAny } from 'zod';
import { JsonObject } from '../../../core/llm/llm.types';
import { AppLocale } from '../../../shared/i18n/locale';
import { AskVeraToolOutput, AskVeraToolPort, PaidFeature } from '../../ai-assistant/services/ask-vera-tool.port';
import { ActionOutcome, AssistantActionExecutorPort } from '../../assistant-chat/services/assistant-action-executor.port';
import { PendingActionExecutorPort } from '../../whatsapp-chat/services/pending-action-executor.port';
import { manualCanceledText, transactionCreateDescription } from '../domain/manual-expense-texts';
import { TransactionCreateInput, transactionCreateInputSchema } from '../validation/manual-expense.schemas';
import { ManualExpenseProposal, ManualExpenseRecorded, ManualExpenseService } from './manual-expense.service';

export const TRANSACTION_CREATE_TOOL: string = 'transaction_create';

@Injectable()
export class TransactionCreateTool extends AskVeraToolPort {
    public readonly name: string = TRANSACTION_CREATE_TOOL;
    public readonly feature: PaidFeature = 'whatsapp';
    public readonly kind: AskVeraToolPort['kind'] = 'proposal';
    public readonly inputSchema: ZodTypeAny = transactionCreateInputSchema;

    public constructor(private readonly expenses: ManualExpenseService) {
        super();
    }

    public description(locale: AppLocale): string {
        return transactionCreateDescription(locale);
    }

    public async run(input: unknown): Promise<AskVeraToolOutput> {
        const proposal: ManualExpenseProposal = await this.expenses.propose(input as TransactionCreateInput);
        if (proposal.status !== 'proposed') {
            return { payload: { ...proposal } };
        }
        return { payload: { status: 'proposed' }, proposal: { summary: proposal.summary, payload: proposal.payload } };
    }
}

@Injectable()
export class TransactionCreateExecutor extends PendingActionExecutorPort {
    public readonly kind: PendingActionExecutorPort['kind'] = 'transaction_create';

    public constructor(private readonly expenses: ManualExpenseService) {
        super();
    }

    public async execute(payload: JsonObject): Promise<string | null> {
        return (await this.expenses.record(payload)).text;
    }

    public describe(payload: JsonObject, locale: AppLocale): string {
        return this.expenses.describe(payload, locale);
    }

    public override canceledText(locale: AppLocale): string {
        return manualCanceledText(locale);
    }
}

@Injectable()
export class TransactionCreateActionExecutor extends AssistantActionExecutorPort {
    public readonly tool: string = TRANSACTION_CREATE_TOOL;

    public constructor(private readonly expenses: ManualExpenseService) {
        super();
    }

    public async stateOf(): Promise<string> {
        return this.expenses.stateOf();
    }

    public async execute(payload: JsonObject): Promise<ActionOutcome> {
        const recorded: ManualExpenseRecorded = await this.expenses.record(payload);
        return { text: recorded.text, reference: recorded.transactionId };
    }
}
