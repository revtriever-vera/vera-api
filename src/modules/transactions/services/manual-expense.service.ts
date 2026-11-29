import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { JsonObject } from '../../../core/llm/llm.types';
import { AppLocale } from '../../../shared/i18n/locale';
import { IdUtil } from '../../../shared/utils/id.util';
import { categoryLabelOf, categoryOfKey } from '../../ai-assistant/services/category-key.resolver';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { CategoryReaderService, SpendingCategory } from '../../spending-categories/services/category-reader.service';
import { DescriptionNormalizerService } from '../../spending-categories/services/description-normalizer.service';
import { TransactionCategorizerService } from '../../spending-categories/services/transaction-categorizer.service';
import { FinancialAccountDomain } from '../domain/financial-account.domain';
import {
    ManualExpenseCheck,
    ManualExpenseRefusal,
    checkManualExpense,
    displayDescription,
    manualExternalIdOf
} from '../domain/manual-expense';
import { cashAccountName, manualProposalSummary, manualRecordedText } from '../domain/manual-expense-texts';
import { BASE_CURRENCY, FinancialAccount, IncomingTransaction, TRANSACTION_SOURCES } from '../domain/transactions.types';
import { ManualExpensePayload, TransactionCreateInput, manualExpensePayloadSchema } from '../validation/manual-expense.schemas';
import { ManualExpenseBlock, ManualExpenseGateService } from './manual-expense-gate.service';
import { TransactionIngestionService } from './transaction-ingestion.service';

export type { ManualExpenseBlock };

export type ManualExpenseProposal =
    | { readonly status: 'proposed'; readonly summary: string; readonly payload: JsonObject }
    | ManualExpenseBlock
    | ManualExpenseRefusal
    | { readonly status: 'unknown_category' };

type ChosenCategory = { readonly found: true; readonly category: SpendingCategory | null } | { readonly found: false };

@Injectable()
export class ManualExpenseService {
    public constructor(
        private readonly accounts: FinancialAccountDomain,
        private readonly ingestion: TransactionIngestionService,
        private readonly categories: CategoryReaderService,
        private readonly categorizer: TransactionCategorizerService,
        private readonly normalizer: DescriptionNormalizerService,
        private readonly gate: ManualExpenseGateService,
        private readonly timezones: CompanyTimezoneService,
        private readonly context: AppContext
    ) {}

    public async propose(input: TransactionCreateInput): Promise<ManualExpenseProposal> {
        const locale: AppLocale = this.context.get().locale;
        const blocked: ManualExpenseBlock | null = await this.gate.blocked(locale);
        if (blocked !== null) {
            return blocked;
        }
        const today: string = await this.timezones.todayInCompany();
        const check: ManualExpenseCheck = checkManualExpense(input.amount, input.date, today);
        if (!check.ok) {
            return check.refusal;
        }
        const chosen: ChosenCategory = await this.chosenOf(input.categoryKey, locale);
        if (!chosen.found) {
            return { status: 'unknown_category' };
        }
        const payload: ManualExpensePayload = await this.payloadOf(input.description, check, chosen.category, today, locale);
        return { status: 'proposed', summary: manualProposalSummary(payload, today, locale), payload };
    }

    public describe(payload: JsonObject, locale: AppLocale): string {
        const parsed: ManualExpensePayload = manualExpensePayloadSchema.parse(payload);
        return manualProposalSummary(parsed, parsed.today, locale);
    }

    public async record(payload: JsonObject): Promise<string> {
        const parsed: ManualExpensePayload = manualExpensePayloadSchema.parse(payload);
        const locale: AppLocale = this.context.get().locale;
        const blocked: ManualExpenseBlock | null = await this.gate.blocked(locale);
        if (blocked !== null) {
            return blocked.say;
        }
        const account: FinancialAccount = await this.accounts.ensureCash({ name: cashAccountName(locale), currency: BASE_CURRENCY });
        await this.ingestion.ingest({ accountId: account.id, source: TRANSACTION_SOURCES.manual, items: [this.itemOf(parsed, account)] });
        return manualRecordedText(parsed, await this.timezones.todayInCompany(), locale);
    }

    private itemOf(parsed: ManualExpensePayload, account: FinancialAccount): IncomingTransaction {
        return {
            externalId: manualExternalIdOf(parsed.proposalId),
            date: parsed.date,
            amountMinor: -parsed.amountMinor,
            currency: account.currency,
            description: parsed.description,
            categoryId: parsed.categoryId
        };
    }

    private async payloadOf(
        text: string,
        check: Extract<ManualExpenseCheck, { ok: true }>,
        category: SpendingCategory | null,
        today: string,
        locale: AppLocale
    ): Promise<ManualExpensePayload> {
        const description: string = displayDescription(text);
        return {
            proposalId: IdUtil.newId(),
            amountMinor: check.amountMinor,
            description,
            date: check.date,
            today,
            categoryId: category?.id ?? null,
            categoryLabel: await this.labelOf(category, description, check.amountMinor, locale)
        };
    }

    private async chosenOf(key: string | undefined, locale: AppLocale): Promise<ChosenCategory> {
        if (key === undefined) {
            return { found: true, category: null };
        }
        const category: SpendingCategory | null = categoryOfKey(await this.categories.listForCompany(), key, locale);
        return category === null || category.kind === 'income' ? { found: false } : { found: true, category };
    }

    private async labelOf(
        chosen: SpendingCategory | null,
        description: string,
        amountMinor: number,
        locale: AppLocale
    ): Promise<string | null> {
        if (chosen !== null) {
            return categoryLabelOf(chosen, locale);
        }
        const categoryId: string | null = (
            await this.categorizer.categorize({
                amountMinor: -amountMinor,
                normalizedDescription: this.normalizer.normalize(description),
                counterpartyKey: null,
                providerCategoryId: null
            })
        ).categoryId;
        return categoryId === null ? null : categoryLabelOf(await this.categories.requireById(categoryId), locale);
    }
}
