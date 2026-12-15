import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import {
    ScriptedConversation,
    ScriptedConversationService,
    ScriptedMessage,
    ScriptedMessageInput
} from '../../assistant-chat/services/scripted-conversation.service';
import { PositionIntakeService, PositionPreview } from '../../investment-import/services/position-intake.service';
import { OnboardingActionOutOfStepError } from '../domain/onboarding.errors';
import { PORTFOLIO_STEPS } from '../domain/script/portfolio/portfolio.types';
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
import { SustainCue, wroteDataIn } from '../domain/script/script-sustain';
import {
    SCRIPT_MODULES,
    SCRIPT_STATUSES,
    ScriptAction,
    ScriptEffect,
    ScriptMessage,
    ScriptModule,
    ScriptModules,
    ScriptState,
    ScriptTurn
} from '../domain/script/script.types';
import { AiFacts, OnboardingAccountService } from '../services/onboarding-account.service';
import { OnboardingInsightsService } from '../services/onboarding-insights.service';
import { OnboardingLogService } from '../services/onboarding-log.service';
import { SpendingScriptService } from '../services/spending-script.service';
import { OnboardingConversationView } from '../validation/onboarding-conversation.schemas';
import { conversationViewOf } from './onboarding-conversation.view';
import { storedScriptOf } from './onboarding-state.view';

export interface ConversationFileOptions {
    readonly modelConsent: boolean;
    readonly enableModule: ScriptModule | null;
}

type FileRoute =
    { readonly view: OnboardingConversationView } | { readonly read: Extract<FileStep, { kind: 'read' }>; readonly script: ScriptState };

interface ScriptSession {
    readonly record: OnboardingState;
    readonly conversationId: string;
    readonly script: ScriptState;
}

interface InsertedMessage {
    readonly at: number;
    readonly message: ScriptMessage;
}

function withInserted(messages: readonly ScriptMessage[], inserts: readonly InsertedMessage[]): ScriptMessage[] {
    const merged: ScriptMessage[] = [...messages];
    for (const insert of [...inserts].reverse()) {
        merged.splice(insert.at, 0, insert.message);
    }
    return merged;
}

function inputOf(message: ScriptMessage): ScriptedMessageInput {
    return { role: message.role, text: message.text, payload: message.payload };
}

function withAccountModules(script: ScriptState, modules: ScriptModules): ScriptState {
    if (!script.chosen) {
        return script;
    }
    return { ...script, modules: { portfolio: modules.portfolio, spending: modules.spending } };
}

function withAccountFacts(script: ScriptState, modules: ScriptModules, ai: AiFacts): ScriptState {
    return { ...withAccountModules(script, modules), aiAvailable: ai.aiAvailable, askAiConsent: ai.askAiConsent };
}

function firstNameOf(name: string): string | null {
    const first: string | undefined = name.trim().split(/\s+/)[0];
    return first === undefined || first === '' ? null : first;
}

@Injectable()
export class OnboardingConversationApplication {
    public constructor(
        private readonly onboarding: OnboardingStateDomain,
        private readonly conversations: ScriptedConversationService,
        private readonly account: OnboardingAccountService,
        private readonly positions: PositionIntakeService,
        private readonly investmentFiles: InvestmentFileIntakeService,
        private readonly spending: SpendingScriptService,
        private readonly insights: OnboardingInsightsService,
        private readonly log: OnboardingLogService
    ) {}

    @UsingTransaction()
    public async open(): Promise<OnboardingConversationView> {
        return this.viewOf(await this.session());
    }

    @UsingTransaction()
    public async act(action: ScriptAction): Promise<OnboardingConversationView> {
        const session: ScriptSession = await this.session();
        const prepared: ScriptAction = await this.prepared(session.script, action);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(session.script, prepared);
        const cue: SustainCue = { before: session.script, wrote: wroteDataIn(prepared, turn) };
        const saved: ScriptSession = await this.persist(session.record, session.conversationId, turn, cue);
        this.log.scriptAction(action.type, session.script.status, saved.script.status);
        return this.viewOf(saved);
    }

    public async previewPositions(input: string | UploadedReport | undefined, consent: boolean): Promise<PositionPreview> {
        const script: ScriptState | null = storedScriptOf(await this.onboarding.current());
        if (
            script?.step !== PORTFOLIO_STEPS.sources ||
            script.status !== SCRIPT_STATUSES.active ||
            !(await this.account.currentModules()).portfolio
        ) {
            throw new OnboardingActionOutOfStepError(
                'CONFIRM_POSITIONS',
                script?.step ?? 'modules',
                script?.status ?? SCRIPT_STATUSES.active
            );
        }
        await this.account.assertAiAllowed();
        return this.positions.preview(typeof input === 'string' ? input : this.investmentFiles.present(input).buffer, consent);
    }

    public async receive(upload: UploadedReport | undefined, options: ConversationFileOptions): Promise<OnboardingConversationView> {
        const present: UploadedReport = this.investmentFiles.present(upload);
        const file: ScriptFile = await this.fileOf(present, options);
        const route: FileRoute = await this.routeFile(file);
        if ('view' in route) {
            return route.view;
        }
        return this.settleFile(file, await this.read(present, route));
    }

    private async fileOf(present: UploadedReport, options: ConversationFileOptions): Promise<ScriptFile> {
        const facts: InvestmentFileFacts = await this.investmentFiles.describe(present);
        const format: ScriptFile['format'] =
            facts.format === 'unknown' ? (this.spending.formatOf(present.buffer) ?? facts.format) : facts.format;
        return { ...facts, format, modelConsent: options.modelConsent, enableModule: options.enableModule };
    }

    private async read(present: UploadedReport, route: Extract<FileRoute, { read: unknown }>): Promise<ScriptFileOutcome> {
        if (route.read.module === SCRIPT_MODULES.spending) {
            return { module: SCRIPT_MODULES.spending, result: await this.spending.read(present, route.read.consent, route.script) };
        }
        const result: InvestmentFileOutcome = await this.investmentFiles.read(present, route.read.consent);
        return { module: SCRIPT_MODULES.portfolio, result };
    }

    @UsingTransaction()
    private async routeFile(file: ScriptFile): Promise<FileRoute> {
        const session: ScriptSession = await this.session();
        const step: FileStep = ONBOARDING_FILES.receive(session.script, file, null);
        if (step.kind === 'read') {
            return { read: step, script: session.script };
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
        const saved: ScriptSession = await this.persist(session.record, session.conversationId, turn, {
            before: session.script,
            wrote: read
        });
        this.log.scriptFile(file.format, read, saved.script.status);
        return this.viewOf(saved);
    }

    private async prepared(state: ScriptState, action: ScriptAction): Promise<ScriptAction> {
        const review: ScriptState['portfolio']['review'] = state.portfolio.review;
        if (action.type !== 'CONFIRM_IMPORT') {
            return this.spending.prepared(state, action);
        }
        if (review === null) {
            return action;
        }
        return { ...action, stale: !(await this.investmentFiles.isOpen(review.previewId)) };
    }

    private async session(): Promise<ScriptSession> {
        const user: { readonly id: string; readonly name: string } = await this.account.currentUser();
        const record: OnboardingState = await this.onboarding.lockForScript();
        const conversation: ScriptedConversation = await this.conversations.openOnboarding(user.id, new Date());
        const stored: ScriptState | null = storedScriptOf(record);
        if (stored !== null) {
            return { record, conversationId: conversation.id, script: await this.withFacts(stored) };
        }
        this.log.scriptStarted();
        const started: ScriptSession = await this.persist(record, conversation.id, ONBOARDING_SCRIPT.initial(firstNameOf(user.name)), null);
        return { ...started, script: await this.withFacts(started.script) };
    }

    private async withFacts(script: ScriptState): Promise<ScriptState> {
        return withAccountFacts(script, await this.account.currentModules(), await this.account.aiFacts());
    }

    private async persist(
        record: OnboardingState,
        conversationId: string,
        turn: ScriptTurn,
        cue: SustainCue | null
    ): Promise<ScriptSession> {
        const inserts: InsertedMessage[] = [];
        for (const effect of turn.effects) {
            inserts.push(...(await this.apply(effect)));
        }
        const said: ScriptTurn = await this.insights.sustainTold(cue, turn);
        await this.conversations.append(conversationId, withInserted(said.messages, inserts).map(inputOf), new Date());
        const finished: boolean = said.state.status === SCRIPT_STATUSES.done;
        const saved: OnboardingState = await this.onboarding.saveScript(record, said.state, finished);
        return { record: saved, conversationId, script: said.state };
    }

    private async apply(effect: ScriptEffect): Promise<InsertedMessage[]> {
        if (effect.type === 'evolutionPreview') {
            const message: ScriptMessage | null = await this.insights.evolutionMessage();
            return message === null ? [] : [{ at: effect.at, message }];
        }
        await this.write(effect);
        return [];
    }

    private async write(effect: Exclude<ScriptEffect, { type: 'evolutionPreview' }>): Promise<void> {
        if (effect.type === 'declaredPositions') {
            return this.positions.confirm(effect.positions);
        }
        if (effect.type === 'portfolioImport') {
            await this.investmentFiles.commit(effect.previewId);
            return;
        }
        if (effect.type === 'savingsGoal') {
            return this.spending.saveGoal(effect.goalBps, effect.incomeMinor);
        }
        if (effect.type === 'aiConsent') {
            return this.account.allowAi();
        }
        return this.account.changeModules(effect.modules);
    }

    private async viewOf(session: ScriptSession): Promise<OnboardingConversationView> {
        const messages: ScriptedMessage[] = await this.conversations.history(session.conversationId);
        const modules: ScriptModules = await this.account.currentModules();
        return conversationViewOf({
            conversationId: session.conversationId,
            script: ONBOARDING_SCRIPT.view(session.script),
            modules,
            messages
        });
    }
}
