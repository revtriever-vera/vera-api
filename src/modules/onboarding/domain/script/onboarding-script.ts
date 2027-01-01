import { OnboardingActionOutOfStepError } from '../onboarding.errors';
import { DASHBOARD_CHIP, moduleChips } from './script-chips';
import { INITIAL_PORTFOLIO_STATE } from './portfolio/portfolio.types';
import { INITIAL_SPENDING_STATE } from './spending/spending.types';
import { setupPendingKeyOf, stepPendingLabelOf } from './script-pending';
import { textIntentsOf } from './script-text';
import { addPending, emit, isRunningStep, isWelcomeStep, me, say, startTurn, sys, withState } from './script-turn';
import {
    DEFAULT_SCRIPT_CAPABILITIES,
    DONE_STEP,
    MODULE_ENTRY_STEPS,
    PendingItem,
    SCRIPT_ACTION_TYPES,
    SCRIPT_ROLES,
    SCRIPT_STATUSES,
    SCRIPT_VERSION,
    ScriptAction,
    ScriptActionHandler,
    ScriptActionType,
    ScriptCapabilities,
    ScriptCard,
    ScriptChip,
    ScriptFlow,
    ScriptGlobalActions,
    ScriptModules,
    ScriptPayload,
    ScriptRole,
    ScriptState,
    ScriptStepDefinition,
    ScriptTurn,
    ScriptView,
    SKELETON_ACTION_TYPES,
    STEP_ACTION_TYPES,
    StepActionType,
    WELCOME_STEPS
} from './script.types';

type SkeletonActionType = (typeof SKELETON_ACTION_TYPES)[number];
type ChooseModules = Extract<ScriptAction, { type: 'CHOOSE_MODULES' }>;
type TextAction = Extract<ScriptAction, { type: 'TEXT' }>;

const FIXED_LABELS: Readonly<Record<string, string>> = {
    [WELCOME_STEPS.modules]: 'Escolher o que acompanhar',
    [WELCOME_STEPS.explain]: 'Explicar os módulos',
    [MODULE_ENTRY_STEPS.portfolio]: 'Investimentos',
    [MODULE_ENTRY_STEPS.spending]: 'Gastos',
    [DONE_STEP]: 'Pronto'
};

const CHOOSE_PENDING: PendingItem = {
    key: setupPendingKeyOf(WELCOME_STEPS.modules),
    label: stepPendingLabelOf(WELCOME_STEPS.modules) ?? WELCOME_STEPS.modules
};

const ACCEPTS: Readonly<Record<SkeletonActionType, (state: ScriptState) => boolean>> = {
    CHOOSE_MODULES: (state: ScriptState): boolean => !state.chosen && state.status !== SCRIPT_STATUSES.done,
    EXPLAIN: (state: ScriptState): boolean => state.status === SCRIPT_STATUSES.active && state.step === WELCOME_STEPS.modules,
    SKIP: (state: ScriptState): boolean => state.status === SCRIPT_STATUSES.active,
    RESUME: (state: ScriptState): boolean => state.status !== SCRIPT_STATUSES.active,
    FINISH_NOW: (state: ScriptState): boolean => state.status !== SCRIPT_STATUSES.done,
    GO_DASHBOARD: (state: ScriptState): boolean => state.status === SCRIPT_STATUSES.done,
    TEXT: (): boolean => true
};

function isSkeletonActionType(type: ScriptActionType): type is SkeletonActionType {
    return (SKELETON_ACTION_TYPES as readonly string[]).includes(type);
}

function isStepActionType(type: ScriptActionType): type is StepActionType {
    return (STEP_ACTION_TYPES as readonly string[]).includes(type);
}

export function isScriptActionType(type: string): type is ScriptActionType {
    return (SCRIPT_ACTION_TYPES as readonly string[]).includes(type);
}

function planFor(modules: ScriptModules): string[] {
    const plan: string[] = [];
    if (modules.portfolio) {
        plan.push(MODULE_ENTRY_STEPS.portfolio);
    }
    if (modules.spending) {
        plan.push(MODULE_ENTRY_STEPS.spending);
    }
    return plan;
}

function choiceLabelOf(action: ChooseModules): string {
    if (action.portfolio && action.spending) {
        return 'Os dois';
    }
    return action.portfolio ? 'Meus investimentos' : 'Meus gastos';
}

function choiceAnswerOf(modules: ScriptModules): string {
    if (modules.portfolio && modules.spending) {
        return 'Fechado, os dois ligados. Começo pelos investimentos.';
    }
    const off: string = modules.portfolio ? 'Gastos' : 'Investimentos';
    return `Fechado. ${off} fica desligado por enquanto; dá para ligar em Configurações › Módulos, ou é só me pedir aqui.`;
}

function greetingOf(name: string | null): string {
    return name === null ? 'Oi!' : `Oi, ${name}!`;
}

const INITIAL_STATE: ScriptState = {
    version: SCRIPT_VERSION,
    status: SCRIPT_STATUSES.active,
    step: WELCOME_STEPS.modules,
    plan: [],
    chosen: false,
    modules: { portfolio: false, spending: false },
    pending: [],
    offered: null,
    moduleOffer: null,
    sustainTold: null,
    portfolio: INITIAL_PORTFOLIO_STATE,
    spending: INITIAL_SPENDING_STATE
};

function stepsWord(count: number): string {
    return count === 1 ? 'etapa' : 'etapas';
}

function chipsBelongToStep(offered: readonly ScriptChip[], step: ScriptStepDefinition): boolean {
    return (
        offered.length > 0 &&
        offered.every((chip: ScriptChip): boolean => isStepActionType(chip.action.type) && step.actions[chip.action.type] !== undefined)
    );
}

function scriptPayloadOf(card: ScriptCard | undefined, chips: readonly ScriptChip[] | undefined): ScriptPayload {
    const presentChips: readonly ScriptChip[] | undefined = chips !== undefined && chips.length > 0 ? chips : undefined;
    if (card === undefined) {
        return presentChips === undefined ? {} : { chips: presentChips };
    }
    return presentChips === undefined ? { card } : { card, chips: presentChips };
}

function offeredBank(payload: ScriptPayload, filteredChips: readonly ScriptChip[] | undefined): boolean {
    if (payload.card?.type === 'bankConnect') {
        return true;
    }
    if (payload.chips === undefined || filteredChips === undefined) {
        return false;
    }
    const kept: ReadonlySet<ScriptChip> = new Set<ScriptChip>(filteredChips);
    return payload.chips.some((chip: ScriptChip): boolean => !kept.has(chip));
}

function disabledTextOf(role: ScriptRole, text: string, step: ScriptStepDefinition | undefined, offered: boolean): string {
    if (!offered || role !== SCRIPT_ROLES.vera || step?.disabledText === undefined) {
        return text;
    }
    return step.disabledText;
}

function disabledDisplayOf(
    role: ScriptRole,
    text: string,
    payload: ScriptPayload,
    step: ScriptStepDefinition | undefined,
    flow: ScriptFlow
): DisplayedScriptMessage {
    if (payload.card === undefined && payload.chips === undefined) {
        return { text, payload };
    }
    const card: ScriptCard | undefined = payload.card?.type === 'bankConnect' ? undefined : payload.card;
    const chips: readonly ScriptChip[] | undefined =
        step?.filterOffered === undefined ? payload.chips : step.filterOffered(payload.chips ?? [], flow);
    return {
        text: disabledTextOf(role, text, step, offeredBank(payload, chips)),
        payload: scriptPayloadOf(card, chips)
    };
}

export interface DisplayedScriptMessage {
    readonly text: string;
    readonly payload: ScriptPayload;
}

export class OnboardingScript implements ScriptFlow {
    public readonly bankConnectionsEnabled: boolean = true;
    private readonly steps: ReadonlyMap<string, ScriptStepDefinition>;

    public constructor(
        steps: readonly ScriptStepDefinition[],
        private readonly globals: ScriptGlobalActions = {}
    ) {
        this.steps = new Map<string, ScriptStepDefinition>(
            steps.map((step: ScriptStepDefinition): [string, ScriptStepDefinition] => [step.key, step])
        );
    }

    public flowWith(capabilities: ScriptCapabilities): ScriptFlow {
        return {
            bankConnectionsEnabled: capabilities.bankConnectionsEnabled,
            advance: (turn: ScriptTurn): ScriptTurn => this.advanceWith(turn, capabilities),
            enter: (turn: ScriptTurn, step: string): ScriptTurn => this.enterWith(turn, step, capabilities),
            labelOf: (step: string): string => this.labelOf(step),
            pendingOf: (step: string): PendingItem => this.pendingOf(step),
            offeredPayload: (state: ScriptState): ScriptPayload => this.offeredPayloadWith(state, capabilities)
        };
    }

    public initial(name: string | null): ScriptTurn {
        return say(
            startTurn(INITIAL_STATE),
            [
                `${greetingOf(name)} Eu sou a Vera. Vou montar sua conta com você em poucos minutos.`,
                'Para começar: o que você quer acompanhar aqui?'
            ],
            { chips: moduleChips(true) }
        );
    }

    public reduce(state: ScriptState, action: ScriptAction, capabilities: ScriptCapabilities = DEFAULT_SCRIPT_CAPABILITIES): ScriptTurn {
        const turn: ScriptTurn = startTurn(state);
        const flow: ScriptFlow = this.flowWith(capabilities);
        const handler: ScriptActionHandler | undefined = this.stepHandlerOf(state, action) ?? this.globalOf(action);
        if (handler !== undefined) {
            return handler(turn, action, flow);
        }
        if (!this.accepts(state, action)) {
            throw new OnboardingActionOutOfStepError(action.type, state.step, state.status);
        }
        return this.runSkeleton(turn, action, flow);
    }

    public view(state: ScriptState): ScriptView {
        const activeStep: string = this.steps.get(state.step)?.aliasOf ?? state.step;
        return {
            status: state.status,
            step: state.status === SCRIPT_STATUSES.done ? DONE_STEP : activeStep,
            remainingSteps: new Set<string>(state.plan).size + (state.chosen ? 0 : 1),
            pending: state.pending
        };
    }

    public advance(turn: ScriptTurn): ScriptTurn {
        return this.advanceWith(turn, DEFAULT_SCRIPT_CAPABILITIES);
    }

    public enter(turn: ScriptTurn, step: string): ScriptTurn {
        return this.enterWith(turn, step, DEFAULT_SCRIPT_CAPABILITIES);
    }

    public pendingOf(step: string): PendingItem {
        return { key: setupPendingKeyOf(step), label: stepPendingLabelOf(step) ?? `Configuração: ${this.labelOf(step)}` };
    }

    public labelOf(step: string): string {
        return this.steps.get(step)?.label ?? FIXED_LABELS[step] ?? step;
    }

    public offeredPayload(state: ScriptState): ScriptPayload {
        return this.offeredPayloadWith(state, DEFAULT_SCRIPT_CAPABILITIES);
    }

    public displayLastMessage(
        view: Pick<ScriptView, 'status' | 'step'>,
        role: ScriptRole,
        text: string,
        payload: ScriptPayload,
        capabilities: ScriptCapabilities = DEFAULT_SCRIPT_CAPABILITIES
    ): DisplayedScriptMessage {
        if (capabilities.bankConnectionsEnabled || view.status !== SCRIPT_STATUSES.active) {
            return { text, payload };
        }
        const step: ScriptStepDefinition | undefined = this.stepDefinitionOf(view.step);
        return disabledDisplayOf(role, text, payload, step, this.flowWith(capabilities));
    }

    private advanceWith(turn: ScriptTurn, capabilities: ScriptCapabilities): ScriptTurn {
        const [next, ...rest] = turn.state.plan;
        if (next === undefined) {
            return this.finish(turn);
        }
        const planned: ScriptTurn = withState(turn, { plan: rest });
        if (this.steps.has(next)) {
            return this.enterWith(planned, next, capabilities);
        }
        return this.advanceWith(addPending(planned, this.pendingOf(next)), capabilities);
    }

    private enterWith(turn: ScriptTurn, step: string, capabilities: ScriptCapabilities): ScriptTurn {
        const definition: ScriptStepDefinition | undefined = this.steps.get(step);
        if (definition === undefined) {
            return this.advanceWith(addPending(turn, this.pendingOf(step)), capabilities);
        }
        return definition.enter(withState(turn, { step }), this.flowWith(capabilities));
    }

    private offeredPayloadWith(state: ScriptState, capabilities: ScriptCapabilities): ScriptPayload {
        const offered: ScriptState['offered'] = state.offered;
        if (offered === null) {
            return {};
        }
        const flow: ScriptFlow = this.flowWith(capabilities);
        const step: ScriptStepDefinition | undefined = this.activeStepOf(state);
        const chips: readonly ScriptChip[] = step?.filterOffered?.(offered, flow) ?? offered;
        return scriptPayloadOf(this.offScriptCardOf(state, chips, flow), chips);
    }

    private stepDefinitionOf(step: string): ScriptStepDefinition | undefined {
        const activeStep: string = this.steps.get(step)?.aliasOf ?? step;
        return this.steps.get(activeStep);
    }

    private activeStepOf(state: ScriptState): ScriptStepDefinition | undefined {
        return this.stepDefinitionOf(state.step);
    }

    private stepHandlerOf(state: ScriptState, action: ScriptAction): ScriptActionHandler | undefined {
        const type: ScriptActionType = action.type;
        if (state.status !== SCRIPT_STATUSES.active || !isStepActionType(type)) {
            return undefined;
        }
        return this.steps.get(state.step)?.actions[type];
    }

    private globalOf(action: ScriptAction): ScriptActionHandler | undefined {
        const type: ScriptActionType = action.type;
        return isStepActionType(type) ? this.globals[type] : undefined;
    }

    private accepts(state: ScriptState, action: ScriptAction): boolean {
        const type: ScriptActionType = action.type;
        return isSkeletonActionType(type) && ACCEPTS[type](state);
    }

    private runSkeleton(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
        switch (action.type) {
            case 'CHOOSE_MODULES':
                return this.chooseModules(turn, action, flow);
            case 'EXPLAIN':
                return this.explain(turn);
            case 'SKIP':
                return this.skip(turn);
            case 'RESUME':
                return this.resume(turn, action.authorizedConnections ?? 0, flow);
            case 'FINISH_NOW':
                return this.finishNow(turn);
            case 'GO_DASHBOARD':
                return this.goDashboard(turn);
            case 'TEXT':
                return this.text(turn, action, flow);
            default:
                throw new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
        }
    }

    private chooseModules(turn: ScriptTurn, action: ChooseModules, flow: ScriptFlow): ScriptTurn {
        const modules: ScriptModules = { portfolio: action.portfolio, spending: action.spending };
        const answered: ScriptTurn = me(turn, action.typed ?? choiceLabelOf(action));
        const chosen: ScriptTurn = withState(answered, { modules, chosen: true, status: SCRIPT_STATUSES.active });
        const said: ScriptTurn = say(emit(chosen, { type: 'modules', modules }), choiceAnswerOf(modules));
        return flow.advance(withState(said, { plan: planFor(modules) }));
    }

    private explain(turn: ScriptTurn): ScriptTurn {
        const answered: ScriptTurn = withState(me(turn, 'Ainda não sei'), { step: WELCOME_STEPS.explain });
        return say(
            answered,
            [
                'Sem problema. São dois módulos, e dá para ligar o outro quando quiser:',
                'Investimentos soma o que você tem em corretoras, no exterior e em cripto, numa moeda só, e compara com a divisão que você quer.',
                'Gastos traz o extrato do banco, separa por categoria e mostra onde dá para cortar para chegar numa meta.'
            ],
            { chips: moduleChips(false) }
        );
    }

    private skip(turn: ScriptTurn): ScriptTurn {
        const state: ScriptState = turn.state;
        const plan: readonly string[] = isWelcomeStep(state.step) ? state.plan : [state.step, ...state.plan];
        const paused: ScriptTurn = withState(me(turn, 'Continuar depois'), { status: SCRIPT_STATUSES.paused, plan });
        const said: ScriptTurn = say(
            paused,
            'Tudo bem. Guardei a conversa e tudo o que você já fez. No painel fica um cartão para você continuar daqui, quando quiser.'
        );
        const remaining: number = this.view(said.state).remainingSteps;
        return sys(
            said,
            `A pessoa vai para o painel. Cartão "Continuar configuração · ${String(remaining)} ${stepsWord(remaining)} pela frente".`
        );
    }

    private resume(turn: ScriptTurn, authorizedConnections: number, flow: ScriptFlow): ScriptTurn {
        const state: ScriptState = turn.state;
        const reopened: ScriptTurn = sys(
            turn,
            'A pessoa tocou em "Continuar configuração" no painel. A conversa reabre com todo o histórico acima.'
        );
        if (!state.chosen) {
            return this.reopenChoice(reopened);
        }
        if (state.status === SCRIPT_STATUSES.done) {
            return say(
                reopened,
                'Sua configuração já está concluída. Se quiser ligar outro módulo ou mandar mais arquivos, é só pedir aqui.'
            );
        }
        return this.continuePlan(reopened, authorizedConnections, flow);
    }

    private reopenChoice(turn: ScriptTurn): ScriptTurn {
        return say(
            withState(turn, { status: SCRIPT_STATUSES.active, step: WELCOME_STEPS.modules }),
            'Que bom te ver de volta. Para começar: o que você quer acompanhar aqui?',
            { chips: moduleChips(true) }
        );
    }

    private continuePlan(reopened: ScriptTurn, authorizedConnections: number, flow: ScriptFlow): ScriptTurn {
        const [first, ...rest] = reopened.state.plan;
        const resolved: string | undefined =
            first === undefined ? undefined : (this.steps.get(first)?.resolveResume?.(authorizedConnections) ?? first);
        const plan: readonly string[] = resolved === undefined ? [] : [resolved, ...rest];
        const where: string = resolved === undefined ? 'o próximo passo' : this.labelOf(resolved);
        const said: ScriptTurn = say(
            withState(reopened, { status: SCRIPT_STATUSES.active, plan }),
            `Que bom te ver de volta. Continuo de onde paramos: ${where}.`
        );
        return flow.advance(said);
    }

    private finishNow(turn: ScriptTurn): ScriptTurn {
        const state: ScriptState = turn.state;
        const current: readonly string[] = isWelcomeStep(state.step) || state.step === DONE_STEP ? [] : [state.step];
        const left: readonly string[] = [
            ...new Set<string>(state.status === SCRIPT_STATUSES.paused ? state.plan : [...current, ...state.plan])
        ];
        const listed: ScriptTurn = left.reduce(
            (acc: ScriptTurn, step: string): ScriptTurn => addPending(acc, this.pendingOf(step)),
            me(turn, 'Concluir agora')
        );
        const withChoice: ScriptTurn = state.chosen ? listed : addPending(listed, CHOOSE_PENDING);
        const closing: string =
            left.length > 0 || !state.chosen
                ? 'Fechado. Concluí com o que já temos; o que faltou fica como pendência no painel, e você pode me chamar para seguir quando quiser.'
                : 'Fechado.';
        return this.finish(say(withState(withChoice, { plan: [] }), closing));
    }

    private goDashboard(turn: ScriptTurn): ScriptTurn {
        return sys(
            me(turn, 'Ir para o painel'),
            'A pessoa vai para a Visão geral. O que ficou pendente aparece num cartão "Continuar configuração".'
        );
    }

    private text(turn: ScriptTurn, action: TextAction, flow: ScriptFlow): ScriptTurn {
        const text: string = action.text.trim();
        const intent: ScriptAction | undefined = this.textIntentOf(turn.state, text, flow);
        const stepHandler: ScriptActionHandler | undefined = intent === undefined ? undefined : this.stepHandlerOf(turn.state, intent);
        if (intent !== undefined && stepHandler !== undefined) {
            return stepHandler(turn, intent, flow);
        }
        const global: ScriptActionHandler | undefined = intent === undefined ? undefined : this.globalOf(intent);
        if (intent !== undefined && global !== undefined) {
            return global(me(turn, text), intent, flow);
        }
        if (intent !== undefined) {
            return this.runSkeleton(turn, intent, flow);
        }
        return this.offScript(me(turn, text), flow);
    }

    private textIntentOf(state: ScriptState, text: string, flow: ScriptFlow): ScriptAction | undefined {
        const skeletonOrGlobal: ScriptAction | undefined = textIntentsOf(state, text).find(
            (candidate: ScriptAction): boolean => this.accepts(state, candidate) || this.globalOf(candidate) !== undefined
        );
        if (skeletonOrGlobal !== undefined) {
            return skeletonOrGlobal;
        }
        return isRunningStep(state) ? (this.activeStepOf(state)?.textIntent?.(text, flow) ?? undefined) : undefined;
    }

    private offScriptCardOf(state: ScriptState, offered: readonly ScriptChip[], flow: ScriptFlow): ScriptCard | undefined {
        if (!isRunningStep(state)) {
            return undefined;
        }
        const step: ScriptStepDefinition | undefined = this.activeStepOf(state);
        if (step?.offScriptCard === undefined || !chipsBelongToStep(offered, step)) {
            return undefined;
        }
        return typeof step.offScriptCard === 'function' ? step.offScriptCard(flow) : step.offScriptCard;
    }

    private offScriptRedirectOf(turn: ScriptTurn, flow: ScriptFlow): ScriptTurn | null {
        const state: ScriptState = turn.state;
        if (!isRunningStep(state) || state.moduleOffer !== null) {
            return null;
        }
        const step: ScriptStepDefinition | undefined = this.activeStepOf(state);
        if (step?.onOffScript === undefined) {
            return null;
        }
        if (state.offered !== null && !chipsBelongToStep(state.offered, step)) {
            return null;
        }
        return step.onOffScript(turn, flow);
    }

    private offScript(turn: ScriptTurn, flow: ScriptFlow): ScriptTurn {
        const redirected: ScriptTurn | null = this.offScriptRedirectOf(turn, flow);
        if (redirected !== null) {
            return redirected;
        }
        const offered: ScriptState['offered'] = turn.state.offered;
        const said: ScriptTurn = say(
            turn,
            [
                'Aqui eu sigo um roteiro curto para montar a conta, então ainda não respondo perguntas soltas.',
                'Escolhe uma das opções acima ou manda o arquivo. Sua pergunta eu respondo no Perguntar à Vera, depois da configuração.'
            ],
            flow.offeredPayload(turn.state)
        );
        return offered === null && isRunningStep(turn.state) ? flow.enter(said, turn.state.step) : said;
    }

    private finish(turn: ScriptTurn): ScriptTurn {
        const done: ScriptTurn = withState(turn, { step: DONE_STEP, status: SCRIPT_STATUSES.done, plan: [] });
        return say(done, 'Pronto, sua conta está montada. Aqui está o que ficou:', { card: { type: 'summary' }, chips: [DASHBOARD_CHIP] });
    }
}
