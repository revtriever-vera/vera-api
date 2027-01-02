import { Injectable } from '@nestjs/common';
import { BankConnectionReaderService } from '../../bank-connections/services/bank-connection-reader.service';
import { MalvoAvailabilityService } from '../../bank-connections/services/malvo-availability.service';
import { SpendingSettingsWriterService } from '../../spending-summary/services/spending-settings-writer.service';
import { IMPORT_CHANNELS } from '../../transactions/services/transaction-import.service';
import {
    StatementFileFormat,
    StatementFileIntakeService,
    StatementFileOutcome,
    StatementImported,
    UploadedStatement
} from '../../statement-import/services/statement-file-intake.service';
import { bankLabelOf } from '../domain/script/spending/spending-turn';
import { GoalBps, LEGACY_SPENDING_STEPS, SPENDING_STEPS, SpendingAction, SpendingReview } from '../domain/script/spending/spending.types';
import { SCRIPT_STATUSES, ScriptAction, ScriptCapabilities, ScriptState } from '../domain/script/script.types';

type ConfirmStatement = Extract<SpendingAction, { type: 'CONFIRM_STATEMENT' }>;

function reviewToCommit(state: ScriptState): SpendingReview | null {
    const atStatement: boolean = state.status === SCRIPT_STATUSES.active && state.step === SPENDING_STEPS.statement;
    return atStatement ? state.spending.review : null;
}

function isBankConnectedAction(
    action: ScriptAction
): action is Extract<SpendingAction, { type: 'BANK_CONNECTED' | 'PLUGGY_CONNECTED' | 'CREDENTIALS_SAVED' }> {
    return action.type === 'BANK_CONNECTED' || action.type === 'PLUGGY_CONNECTED' || action.type === 'CREDENTIALS_SAVED';
}

function resumesLegacyRange(state: ScriptState, action: ScriptAction): boolean {
    return action.type === 'RESUME' && state.status === SCRIPT_STATUSES.paused && state.plan[0] === LEGACY_SPENDING_STEPS.pluggyRange;
}

@Injectable()
export class SpendingScriptService {
    public constructor(
        private readonly statements: StatementFileIntakeService,
        private readonly settings: SpendingSettingsWriterService,
        private readonly connections: BankConnectionReaderService,
        private readonly availability: MalvoAvailabilityService
    ) {}

    public capabilities(): ScriptCapabilities {
        return { bankConnectionsEnabled: this.availability.enabled };
    }

    public formatOf(bytes: Buffer): StatementFileFormat | null {
        return this.statements.formatOf(bytes);
    }

    public async read(upload: UploadedStatement, consent: boolean | undefined, state: ScriptState): Promise<StatementFileOutcome> {
        return this.statements.read(upload, consent, bankLabelOf(state.spending.bank));
    }

    public async prepared(state: ScriptState, action: ScriptAction): Promise<ScriptAction> {
        if (isBankConnectedAction(action)) {
            return { type: action.type, connections: await this.connections.countAuthorized() };
        }
        if (action.type === 'PLUGGY_RANGE') {
            return { type: 'PLUGGY_RANGE', connections: await this.connections.countAuthorized() };
        }
        if (resumesLegacyRange(state, action)) {
            return { type: 'RESUME', authorizedConnections: await this.connections.countAuthorized() };
        }
        if (action.type === 'CONFIRM_STATEMENT') {
            return this.confirmed(state, action);
        }
        return action;
    }

    public async saveGoal(goalBps: GoalBps): Promise<void> {
        await this.settings.update({ savingsGoalBps: goalBps });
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
