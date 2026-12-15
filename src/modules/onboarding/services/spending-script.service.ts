import { Injectable } from '@nestjs/common';
import { BankConnectionReaderService } from '../../bank-connections/services/bank-connection-reader.service';
import { CredentialsVaultService } from '../../bank-connections/services/credentials-vault.service';
import { SettingsChange, SpendingSettingsWriterService } from '../../spending-summary/services/spending-settings-writer.service';
import { IMPORT_CHANNELS } from '../../transactions/services/transaction-import.service';
import {
    StatementFileFormat,
    StatementFileIntakeService,
    StatementFileOutcome,
    StatementImported,
    UploadedStatement
} from '../../statement-import/services/statement-file-intake.service';
import { bankLabelOf } from '../domain/script/spending/spending-turn';
import { GoalBps, SPENDING_STEPS, SpendingAction, SpendingReview } from '../domain/script/spending/spending.types';
import { SCRIPT_STATUSES, ScriptAction, ScriptState } from '../domain/script/script.types';

type ConfirmStatement = Extract<SpendingAction, { type: 'CONFIRM_STATEMENT' }>;

const VALID_CREDENTIAL: string = 'valid';
const DECLARED_INCOME_MODE: NonNullable<SettingsChange['incomeMode']> = 'declared';

function reviewToCommit(state: ScriptState): SpendingReview | null {
    const atStatement: boolean = state.status === SCRIPT_STATUSES.active && state.step === SPENDING_STEPS.statement;
    return atStatement ? state.spending.review : null;
}

@Injectable()
export class SpendingScriptService {
    public constructor(
        private readonly statements: StatementFileIntakeService,
        private readonly settings: SpendingSettingsWriterService,
        private readonly credentials: CredentialsVaultService,
        private readonly connections: BankConnectionReaderService
    ) {}

    public formatOf(bytes: Buffer): StatementFileFormat | null {
        return this.statements.formatOf(bytes);
    }

    public async read(upload: UploadedStatement, consent: boolean, state: ScriptState): Promise<StatementFileOutcome> {
        return this.statements.read(upload, consent, bankLabelOf(state.spending.bank));
    }

    public async prepared(state: ScriptState, action: ScriptAction): Promise<ScriptAction> {
        switch (action.type) {
            case 'CREDENTIALS_SAVED':
                return { type: action.type, saved: (await this.credentials.current())?.status === VALID_CREDENTIAL };
            case 'PLUGGY_CONNECTED':
                return { type: action.type, connections: await this.connections.countActive() };
            case 'CONFIRM_STATEMENT':
                return this.confirmed(state, action);
            default:
                return action;
        }
    }

    public async saveGoal(goalBps: GoalBps | null, incomeMinor: number | null): Promise<void> {
        const goal: SettingsChange = goalBps === null ? {} : { savingsGoalBps: goalBps };
        const income: SettingsChange = incomeMinor === null ? {} : { incomeMode: DECLARED_INCOME_MODE, declaredIncomeMinor: incomeMinor };
        await this.settings.update({ ...goal, ...income });
    }

    private async confirmed(state: ScriptState, action: ConfirmStatement): Promise<ScriptAction> {
        const review: SpendingReview | null = reviewToCommit(state);
        if (review === null) {
            return action;
        }
        if (!(await this.statements.isOpen(review.previewId))) {
            return { type: action.type, stale: true };
        }
        const saved: StatementImported = await this.statements.commitReading(
            review.previewId,
            { accountId: review.suggestedAccountId, accountName: bankLabelOf(state.spending.bank) },
            IMPORT_CHANNELS.upload
        );
        return { type: action.type, saved };
    }
}
