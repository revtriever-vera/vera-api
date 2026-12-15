import type { AppLocale } from '../../../../shared/i18n/locale';
import { messageOf, withState } from './script-turn';
import {
    SCRIPT_ROLES,
    SCRIPT_STATUSES,
    SUSTAIN_TOLD,
    ScriptAction,
    ScriptActionType,
    ScriptEffect,
    ScriptMessage,
    ScriptState,
    ScriptTurn,
    SustainTold
} from './script.types';

export const SUSTAIN_SCRIPT_LOCALE: AppLocale = 'pt-BR';

export interface SustainSpeech {
    readonly told: SustainTold;
    readonly paragraphs: readonly string[];
    readonly summary: string | null;
}

export interface SustainCue {
    readonly before: ScriptState;
    readonly wrote: boolean;
}

export interface SustainMoment {
    readonly speech: boolean;
    readonly summary: boolean;
}

const DATA_ACTIONS: ReadonlySet<ScriptActionType> = new Set<ScriptActionType>(['CONFIRM_STATEMENT', 'BANK_FIXED', 'PLUGGY_CONNECTED']);

export function wroteDataIn(action: ScriptAction, turn: ScriptTurn): boolean {
    return turn.effects.some((effect: ScriptEffect): boolean => effect.type !== 'aiConsent') || DATA_ACTIONS.has(action.type);
}

export function sustainMomentOf(cue: SustainCue, turn: ScriptTurn): SustainMoment {
    return {
        speech: cue.wrote && cue.before.sustainTold !== SUSTAIN_TOLD.full,
        summary: turn.state.status === SCRIPT_STATUSES.done && cue.before.status !== SCRIPT_STATUSES.done
    };
}

function upgrades(told: SustainTold | null, next: SustainTold): boolean {
    return told === null || (told === SUSTAIN_TOLD.partial && next === SUSTAIN_TOLD.full);
}

function isOpen(message: ScriptMessage | undefined): message is ScriptMessage {
    return message !== undefined && (message.payload.chips !== undefined || message.payload.card !== undefined);
}

function carryingPayload(turn: ScriptTurn, open: ScriptMessage, message: ScriptMessage): ScriptTurn {
    const quiet: ScriptMessage = { ...open, payload: {} };
    return { ...turn, messages: [...turn.messages.slice(0, -1), quiet, { ...message, payload: open.payload }] };
}

function placedAfterOpen(turn: ScriptTurn, text: readonly string[]): ScriptTurn {
    const message: ScriptMessage = messageOf(SCRIPT_ROLES.vera, text, {});
    const last: ScriptMessage | undefined = turn.messages.at(-1);
    if (!isOpen(last)) {
        return { ...turn, messages: [...turn.messages, message] };
    }
    return carryingPayload(turn, last, message);
}

function placedBeforeQuestion(turn: ScriptTurn, text: readonly string[]): ScriptTurn {
    const last: ScriptMessage | undefined = turn.messages.at(-1);
    const veraCount: number = turn.messages.filter((message: ScriptMessage): boolean => message.role === SCRIPT_ROLES.vera).length;
    if (!isOpen(last) || veraCount < 2) {
        return placedAfterOpen(turn, text);
    }
    const message: ScriptMessage = messageOf(SCRIPT_ROLES.vera, text, {});
    return { ...turn, messages: [...turn.messages.slice(0, -1), message, last] };
}

export function withSustainSpeech(turn: ScriptTurn, moment: SustainMoment, speech: SustainSpeech | null): ScriptTurn {
    if (speech === null) {
        return turn;
    }
    if (moment.speech && upgrades(turn.state.sustainTold, speech.told)) {
        return withState(placedBeforeQuestion(turn, speech.paragraphs), { sustainTold: speech.told });
    }
    if (moment.summary && speech.summary !== null) {
        return placedAfterOpen(turn, [speech.summary]);
    }
    return turn;
}
