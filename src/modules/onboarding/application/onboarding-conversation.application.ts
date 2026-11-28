import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import {
    ScriptedConversation,
    ScriptedConversationService,
    ScriptedMessage,
    ScriptedMessageInput
} from '../../assistant-chat/services/scripted-conversation.service';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { CurrentUserService } from '../../identity/services/current-user.service';
import {
    InvestmentFileFacts,
    InvestmentFileIntakeService,
    InvestmentFileOutcome,
    UploadedReport
} from '../../investment-import/services/investment-file-intake.service';
import { OnboardingStateDomain } from '../domain/onboarding-state.domain';
import { OnboardingState } from '../domain/onboarding.types';
import { ONBOARDING_FILES, ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { FileStep, ScriptFile, ScriptFileOutcome } from '../domain/script/script-files';
import {
    SCRIPT_STATUSES,
    ScriptAction,
    ScriptEffect,
    ScriptMessage,
    ScriptModule,
    ScriptModules,
    ScriptState,
    ScriptTurn
} from '../domain/script/script.types';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { OnboardingConversationView, storedScriptStateSchema } from '../validation/onboarding-conversation.schemas';
import { conversationViewOf } from './onboarding-conversation.view';

export interface ConversationFileOptions {
    readonly modelConsent: boolean;
    readonly enableModule: ScriptModule | null;
}

type FileRoute = { readonly view: OnboardingConversationView } | { readonly read: Extract<FileStep, { kind: 'read' }> };

interface ScriptSession {
    readonly record: OnboardingState;
    readonly conversationId: string;
    readonly script: ScriptState;
}

function inputOf(message: ScriptMessage): ScriptedMessageInput {
    return { role: message.role, text: message.text, payload: message.payload };
}

function firstNameOf(name: string): string | null {
    const first: string | undefined = name.trim().split(/\s+/)[0];
    return first === undefined || first === '' ? null : first;
}

function storedScriptOf(record: OnboardingState): ScriptState | null {
    if (record.script === null) {
        return null;
    }
    return storedScriptStateSchema.parse(record.script);
}

@Injectable()
export class OnboardingConversationApplication {
    public constructor(
        private readonly onboarding: OnboardingStateDomain,
        private readonly conversations: ScriptedConversationService,
        private readonly modules: AccountModulesService,
        private readonly currentUser: CurrentUserService,
        private readonly investmentFiles: InvestmentFileIntakeService,
        private readonly log: OnboardingLogService
    ) {}

    @UsingTransaction()
    public async open(): Promise<OnboardingConversationView> {
        return this.viewOf(await this.session());
    }

    @UsingTransaction()
    public async act(action: ScriptAction): Promise<OnboardingConversationView> {
        const session: ScriptSession = await this.session();
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(session.script, await this.prepared(session.script, action));
        const saved: ScriptSession = await this.persist(session.record, session.conversationId, turn);
        this.log.scriptAction(action.type, session.script.status, saved.script.status);
        return this.viewOf(saved);
    }

    public async receive(upload: UploadedReport | undefined, options: ConversationFileOptions): Promise<OnboardingConversationView> {
        const present: UploadedReport = this.investmentFiles.present(upload);
        const facts: InvestmentFileFacts = await this.investmentFiles.describe(present);
        const file: ScriptFile = { ...facts, modelConsent: options.modelConsent, enableModule: options.enableModule };
        const route: FileRoute = await this.routeFile(file);
        if ('view' in route) {
            return route.view;
        }
        const result: InvestmentFileOutcome = await this.investmentFiles.read(present, route.read.consent);
        return this.settleFile(file, { module: 'portfolio', result });
    }

    @UsingTransaction()
    private async routeFile(file: ScriptFile): Promise<FileRoute> {
        const session: ScriptSession = await this.session();
        const step: FileStep = ONBOARDING_FILES.receive(session.script, file, null);
        if (step.kind === 'read') {
            return { read: step };
        }
        return { view: await this.saveFileTurn(session, file, step.turn, false) };
    }

    @UsingTransaction()
    private async settleFile(file: ScriptFile, outcome: ScriptFileOutcome): Promise<OnboardingConversationView> {
        const session: ScriptSession = await this.session();
        const step: FileStep = ONBOARDING_FILES.receive(session.script, file, outcome);
        if (step.kind === 'read') {
            return this.viewOf(session);
        }
        return this.saveFileTurn(session, file, step.turn, true);
    }

    private async saveFileTurn(
        session: ScriptSession,
        file: ScriptFile,
        turn: ScriptTurn,
        read: boolean
    ): Promise<OnboardingConversationView> {
        const saved: ScriptSession = await this.persist(session.record, session.conversationId, turn);
        this.log.scriptFile(file.format, read, saved.script.status);
        return this.viewOf(saved);
    }

    private async prepared(state: ScriptState, action: ScriptAction): Promise<ScriptAction> {
        const review: ScriptState['portfolio']['review'] = state.portfolio.review;
        if (action.type !== 'CONFIRM_IMPORT' || review === null) {
            return action;
        }
        return { ...action, stale: !(await this.investmentFiles.isOpen(review.previewId)) };
    }

    private async session(): Promise<ScriptSession> {
        const user: { readonly id: string; readonly name: string } = await this.currentUser.require();
        const record: OnboardingState = await this.onboarding.lockForScript();
        const conversation: ScriptedConversation = await this.conversations.openOnboarding(user.id, new Date());
        const stored: ScriptState | null = storedScriptOf(record);
        if (stored !== null) {
            return { record, conversationId: conversation.id, script: stored };
        }
        this.log.scriptStarted();
        return this.persist(record, conversation.id, ONBOARDING_SCRIPT.initial(firstNameOf(user.name)));
    }

    private async persist(record: OnboardingState, conversationId: string, turn: ScriptTurn): Promise<ScriptSession> {
        await this.conversations.append(conversationId, turn.messages.map(inputOf), new Date());
        for (const effect of turn.effects) {
            await this.apply(effect);
        }
        const finished: boolean = turn.state.status === SCRIPT_STATUSES.done;
        const saved: OnboardingState = await this.onboarding.saveScript(record, turn.state, finished);
        return { record: saved, conversationId, script: turn.state };
    }

    private async apply(effect: ScriptEffect): Promise<void> {
        if (effect.type === 'portfolioImport') {
            await this.investmentFiles.commit(effect.previewId);
            return;
        }
        await this.modules.change(effect.modules);
    }

    private async viewOf(session: ScriptSession): Promise<OnboardingConversationView> {
        const messages: ScriptedMessage[] = await this.conversations.history(session.conversationId);
        const modules: ScriptModules = await this.modules.current();
        return conversationViewOf({
            conversationId: session.conversationId,
            script: ONBOARDING_SCRIPT.view(session.script),
            modules,
            messages
        });
    }
}
