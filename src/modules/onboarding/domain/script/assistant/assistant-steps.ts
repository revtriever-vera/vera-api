import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { emit, me, say } from '../script-turn';
import { ScriptAction, ScriptFlow, ScriptState, ScriptStepDefinition, ScriptTurn } from '../script.types';
import { ASSISTANT_STEPS } from './assistant.types';

const ALLOW_LABEL: string = 'Permitir';
const DECLINE_LABEL: string = 'Agora não';
const SETTINGS_PATH: string = 'A IA fica desligada; dá para ligar quando quiser em Configurações › Dados e privacidade.';
const AI_UNAVAILABLE: string =
    'Não consegui ligar a IA: ela não está disponível na sua conta agora. Quando voltar, dá para ligar em Configurações › Dados e privacidade.';

function aiConsent(turn: ScriptTurn, action: ScriptAction, flow: ScriptFlow): ScriptTurn {
    if (action.type !== 'AI_CONSENT') {
        throw new OnboardingActionOutOfStepError(action.type, turn.state.step, turn.state.status);
    }
    if (!action.allow) {
        const declined: ScriptTurn = me(turn, DECLINE_LABEL);
        return flow.advance(
            say(
                declined,
                'Tudo bem. Sem a IA, o Perguntar à Vera tira dúvidas sobre o app; dá para ligar em Configurações › Dados e privacidade.'
            )
        );
    }
    const answered: ScriptTurn = me(turn, ALLOW_LABEL);
    if (!turn.state.aiAvailable) {
        return flow.advance(say(answered, AI_UNAVAILABLE));
    }
    const allowed: ScriptTurn = emit(answered, { type: 'aiConsent' });
    return flow.advance(say(allowed, 'Combinado. Já pode me perguntar sobre os seus números no Perguntar à Vera.'));
}

function skippedNote(state: ScriptState): string | null {
    return state.askAiConsent ? SETTINGS_PATH : null;
}

const AI_CONSENT_STEP: ScriptStepDefinition = {
    key: ASSISTANT_STEPS.aiConsent,
    label: 'Perguntas com IA',
    optional: true,
    skippedNote,
    enter: (turn: ScriptTurn, flow: ScriptFlow): ScriptTurn => {
        if (!turn.state.askAiConsent) {
            return flow.advance(turn);
        }
        return say(
            turn,
            [
                'Por último: quer que eu responda suas perguntas sobre os seus números com IA, no Perguntar à Vera?',
                'Para isso, eu envio só totais a um modelo de linguagem. O aviso abaixo diz o que vai e o que nunca vai.'
            ],
            {
                card: { type: 'aiConsent' },
                chips: [
                    { id: 'aiConsent.allow', label: ALLOW_LABEL, action: { type: 'AI_CONSENT', allow: true } },
                    { id: 'aiConsent.decline', label: DECLINE_LABEL, quiet: true, action: { type: 'AI_CONSENT', allow: false } }
                ]
            }
        );
    },
    actions: { AI_CONSENT: aiConsent }
};

export const ASSISTANT_STEP_DEFINITIONS: readonly ScriptStepDefinition[] = [AI_CONSENT_STEP];
