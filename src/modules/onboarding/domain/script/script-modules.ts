import { OnboardingActionOutOfStepError } from '../onboarding.errors';
import { addPending, dropPending, emit, isWelcomeStep, me, say, withState } from './script-turn';
import {
    DONE_STEP,
    MODULE_ENTRY_STEPS,
    ModuleAction,
    SCRIPT_STATUSES,
    ScriptAction,
    ScriptChip,
    ScriptFlow,
    ScriptGlobalActions,
    ScriptModule,
    ScriptModules,
    ScriptPayload,
    ScriptState,
    ScriptTurn
} from './script.types';

type ConfigureModule = Extract<ModuleAction, { type: 'CONFIGURE_MODULE' }>;

export const MODULE_NAMES: Readonly<Record<ScriptModule, string>> = { portfolio: 'Investimentos', spending: 'Gastos' };

function outOfStep(state: ScriptState, action: ScriptAction): OnboardingActionOutOfStepError {
    return new OnboardingActionOutOfStepError(action.type, state.step, state.status);
}

export function offeredOf(state: ScriptState): ScriptPayload {
    return state.offered === null ? {} : { chips: state.offered };
}

function isRunningStep(state: ScriptState): boolean {
    return state.status === SCRIPT_STATUSES.active && !isWelcomeStep(state.step) && state.step !== DONE_STEP;
}

export function configureChips(module: ScriptModule): readonly ScriptChip[] {
    return [
        { id: `configure.${module}.now`, label: 'Configurar agora', action: { type: 'CONFIGURE_MODULE', module, now: true } },
        {
            id: `configure.${module}.later`,
            label: 'Mais tarde',
            quiet: true,
            action: { type: 'CONFIGURE_MODULE', module, now: false }
        }
    ];
}

export function switchOn(turn: ScriptTurn, module: ScriptModule): ScriptTurn {
    const modules: ScriptModules = { ...turn.state.modules, [module]: true };
    return emit(withState(turn, { modules, chosen: true, moduleOffer: null }), { type: 'modules', modules });
}

function enableModule(turn: ScriptTurn, action: ScriptAction): ScriptTurn {
    const state: ScriptState = turn.state;
    if (action.type !== 'ENABLE_MODULE' || action.fromFile === true || !state.chosen) {
        throw outOfStep(state, action);
    }
    const name: string = MODULE_NAMES[action.module];
    if (state.modules[action.module]) {
        return say(turn, `${name} já está ligado.`, offeredOf(state));
    }
    const answered: ScriptTurn = action.typed === true ? turn : me(turn, `Ligar ${name}`);
    return say(switchOn(answered, action.module), `${name} ligado. Quer configurar agora? Leva uns dois minutos.`, {
        chips: configureChips(action.module)
    });
}

function declineFile(turn: ScriptTurn, action: ConfigureModule): ScriptTurn {
    const offer: ScriptState['moduleOffer'] = turn.state.moduleOffer;
    if (offer?.module !== action.module || action.now) {
        throw outOfStep(turn.state, action);
    }
    const resumed: ScriptTurn = withState(me(turn, 'Agora não'), { moduleOffer: null, offered: offer.offered });
    return say(resumed, 'Descartei o arquivo. Seguimos de onde paramos.', offer.offered === null ? {} : { chips: offer.offered });
}

function configureNow(turn: ScriptTurn, action: ConfigureModule, flow: ScriptFlow): ScriptTurn {
    const state: ScriptState = turn.state;
    const entry: string = MODULE_ENTRY_STEPS[action.module];
    const current: readonly string[] = isRunningStep(state) ? [state.step] : [];
    const plan: readonly string[] = [entry, ...current, ...state.plan.filter((step: string): boolean => step !== entry)];
    const answered: ScriptTurn = dropPending(me(turn, 'Configurar agora'), flow.pendingOf(entry).key);
    return flow.advance(withState(answered, { plan, status: SCRIPT_STATUSES.active }));
}

function configureLater(turn: ScriptTurn, action: ConfigureModule, flow: ScriptFlow): ScriptTurn {
    const entry: string = MODULE_ENTRY_STEPS[action.module];
    const noted: ScriptTurn = addPending(me(turn, 'Mais tarde'), flow.pendingOf(entry));
    const said: ScriptTurn = say(noted, 'Ok. Fica um cartão no painel para você continuar.');
    return isRunningStep(turn.state) ? flow.enter(said, turn.state.step) : said;
}

function configureModule(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'CONFIGURE_MODULE') {
        throw outOfStep(turn.state, action);
    }
    if (!turn.state.modules[action.module]) {
        return declineFile(turn, action);
    }
    return action.now ? configureNow(turn, action, flow) : configureLater(turn, action, flow);
}

export const MODULE_ACTIONS: ScriptGlobalActions = {
    ENABLE_MODULE: (turn: ScriptTurn, action: ScriptAction): ScriptTurn => enableModule(turn, action),
    CONFIGURE_MODULE: configureModule
};
