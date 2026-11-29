import {
    DONE_STEP,
    PendingItem,
    SCRIPT_STATUSES,
    SCRIPT_ROLES,
    ScriptEffect,
    ScriptMessage,
    ScriptPayload,
    ScriptRole,
    ScriptState,
    ScriptTurn,
    WELCOME_STEPS
} from './script.types';

const PARAGRAPH_SEPARATOR: string = '\n\n';
const MINOR_UNIT_BASE: number = 10;
const DEFAULT_FRACTION_DIGITS: number = 2;

export function startTurn(state: ScriptState): ScriptTurn {
    return { state, messages: [], effects: [] };
}

export function withState(turn: ScriptTurn, patch: Partial<ScriptState>): ScriptTurn {
    return { ...turn, state: { ...turn.state, ...patch } };
}

export function say(turn: ScriptTurn, text: string | readonly string[], payload: ScriptPayload = {}): ScriptTurn {
    const pushed: ScriptTurn = push(turn, SCRIPT_ROLES.vera, text, payload);
    if (payload.chips !== undefined) {
        return withState(pushed, { offered: payload.chips });
    }
    if (payload.card !== undefined) {
        return withState(pushed, { offered: null });
    }
    return pushed;
}

export function me(turn: ScriptTurn, text: string): ScriptTurn {
    return push(turn, SCRIPT_ROLES.person, text, {});
}

export function sys(turn: ScriptTurn, text: string): ScriptTurn {
    return push(turn, SCRIPT_ROLES.system, text, {});
}

export function addPending(turn: ScriptTurn, item: PendingItem): ScriptTurn {
    const known: Set<string> = new Set<string>(turn.state.pending.map((pending: PendingItem): string => pending.key));
    if (known.has(item.key)) {
        return turn;
    }
    return withState(turn, { pending: [...turn.state.pending, item] });
}

export function dropPending(turn: ScriptTurn, key: string): ScriptTurn {
    return withState(turn, { pending: turn.state.pending.filter((pending: PendingItem): boolean => pending.key !== key) });
}

export function emit(turn: ScriptTurn, effect: ScriptEffect): ScriptTurn {
    return { ...turn, effects: [...turn.effects, effect] };
}

export function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`;
}

export function moneyText(minor: number, currency: string): string {
    const format: Intl.NumberFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency });
    const digits: number = format.resolvedOptions().maximumFractionDigits ?? DEFAULT_FRACTION_DIGITS;
    return format.format(minor / MINOR_UNIT_BASE ** digits);
}

export function isWelcomeStep(step: string): boolean {
    return step === WELCOME_STEPS.modules || step === WELCOME_STEPS.explain;
}

export function isRunningStep(state: ScriptState): boolean {
    return state.status === SCRIPT_STATUSES.active && !isWelcomeStep(state.step) && state.step !== DONE_STEP;
}

export function messageOf(role: ScriptRole, text: string | readonly string[], payload: ScriptPayload): ScriptMessage {
    return { role, text: ([] as string[]).concat(text).join(PARAGRAPH_SEPARATOR), payload };
}

function push(turn: ScriptTurn, role: ScriptRole, text: string | readonly string[], payload: ScriptPayload): ScriptTurn {
    return { ...turn, messages: [...turn.messages, messageOf(role, text, payload)] };
}
