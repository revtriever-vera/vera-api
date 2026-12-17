import { describe, expect, it } from 'vitest';
import { OnboardingActionOutOfStepError } from '../../onboarding.errors';
import { ONBOARDING_SCRIPT } from '../onboarding-steps';
import { wroteDataIn } from '../script-sustain';
import { ScriptAction, ScriptEffect, ScriptMessage, ScriptState, ScriptTurn } from '../script.types';

interface Run {
    readonly state: ScriptState;
    readonly log: readonly ScriptMessage[];
    readonly effects: readonly ScriptEffect[];
}

const ONLY_SPENDING: ScriptAction = { type: 'CHOOSE_MODULES', portfolio: false, spending: true };
const SPENDING_LATER: ScriptAction = { type: 'SPEND_PATH', path: 'later' };
const NO_GOAL: ScriptAction = { type: 'GOAL', goalBps: null, incomeMinor: null };
const ALLOW: ScriptAction = { type: 'AI_CONSENT', allow: true };
const DECLINE: ScriptAction = { type: 'AI_CONSENT', allow: false };

function play(askAiConsent: boolean, actions: readonly ScriptAction[], aiAvailable: boolean = askAiConsent): Run {
    const first: ScriptTurn = ONBOARDING_SCRIPT.initial('Marina');
    return actions.reduce(
        (run: Run, action: ScriptAction): Run => {
            const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce({ ...run.state, askAiConsent, aiAvailable }, action);
            return { state: turn.state, log: [...run.log, ...turn.messages], effects: [...run.effects, ...turn.effects] };
        },
        { state: first.state, log: first.messages, effects: [] }
    );
}

function texts(messages: readonly ScriptMessage[]): string[] {
    return messages.map((message: ScriptMessage): string => `${message.role}: ${message.text.split('\n\n')[0] ?? ''}`);
}

describe('permissão de IA na configuração (hill climb #533)', () => {
    it('conta sem a permissão: o último passo pede a IA, com o aviso e dois botões', () => {
        const run: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL]);
        const asked: ScriptMessage | undefined = run.log.at(-1);

        expect(run.state.step).toBe('aiConsent');
        expect(asked?.text).toBe(
            'Por último: quer que eu responda suas perguntas sobre os seus números com IA, no Perguntar à Vera?\n\n' +
                'Para isso, eu envio só totais a um modelo de linguagem. O aviso abaixo diz o que vai e o que nunca vai.'
        );
        expect(asked?.payload).toEqual({
            card: { type: 'aiConsent' },
            chips: [
                { id: 'aiConsent.allow', label: 'Permitir', action: ALLOW },
                { id: 'aiConsent.decline', label: 'Agora não', quiet: true, action: DECLINE }
            ]
        });
        expect(ONBOARDING_SCRIPT.view(run.state).remainingSteps).toBe(0);
    });

    it('"Permitir" pede a gravação da permissão e conclui', () => {
        const run: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL, ALLOW]);

        expect(texts(run.log.slice(-3))).toEqual([
            'person: Permitir',
            'vera: Combinado. Já pode me perguntar sobre os seus números no Perguntar à Vera.',
            'vera: Pronto, sua conta está montada. Aqui está o que ficou:'
        ]);
        expect(run.effects.at(-1)).toEqual({ type: 'aiConsent' });
        expect(run.state.status).toBe('done');
    });

    it('"Agora não" segue sem gravar nada', () => {
        const run: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL, DECLINE]);

        expect(texts(run.log.slice(-3, -1))).toEqual([
            'person: Agora não',
            'vera: Tudo bem. Sem a IA, o Perguntar à Vera tira dúvidas sobre o app; dá para ligar em Configurações › Dados e privacidade.'
        ]);
        expect(run.effects.some((effect: ScriptEffect): boolean => effect.type === 'aiConsent')).toBe(false);
        expect(run.state.status).toBe('done');
    });

    it('conta que já deu a permissão (ou sem IA no plano) não vê o passo', () => {
        const run: Run = play(false, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL]);

        expect(run.state.status).toBe('done');
        expect(run.log.some((message: ScriptMessage): boolean => message.payload.card?.type === 'aiConsent')).toBe(false);
    });

    it('permissão dada em outra tela no meio do caminho: o passo some sem perguntar', () => {
        const chosen: Run = play(true, [ONLY_SPENDING]);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce({ ...chosen.state, askAiConsent: false }, SPENDING_LATER);
        const done: ScriptTurn = ONBOARDING_SCRIPT.reduce({ ...turn.state, askAiConsent: false }, NO_GOAL);

        expect(chosen.state.plan).toEqual(['aiConsent']);
        expect(done.state.status).toBe('done');
    });

    it('"Concluir agora" antes do passo da IA não deixa pendência dele', () => {
        const run: Run = play(true, [ONLY_SPENDING, { type: 'FINISH_NOW' }]);

        expect(run.state.pending.map((item: { readonly key: string }): string => item.key)).toEqual(['setup.spendPath']);
    });

    it('a IA saiu do plano entre a pergunta e o "Permitir": diz que não ligou e não grava nada', () => {
        const asked: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL]);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce({ ...asked.state, askAiConsent: false, aiAvailable: false }, ALLOW);

        expect(texts(turn.messages.slice(0, 2))).toEqual([
            'person: Permitir',
            'vera: Não consegui ligar a IA: ela não está disponível na sua conta agora. Quando voltar, dá para ligar em Configurações › Dados e privacidade.'
        ]);
        expect(turn.effects).toEqual([]);
        expect(turn.state.status).toBe('done');
    });

    it('a permissão já tinha sido dada em outra tela: "Permitir" confirma sem prometer o que não fez', () => {
        const asked: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL]);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce({ ...asked.state, askAiConsent: false, aiAvailable: true }, ALLOW);

        expect(texts(turn.messages.slice(1, 2))).toEqual([
            'vera: Combinado. Já pode me perguntar sobre os seus números no Perguntar à Vera.'
        ]);
        expect(turn.state.status).toBe('done');
    });

    it('"Concluir agora" no passo da IA não promete pendência que não existe', () => {
        const run: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL, { type: 'FINISH_NOW' }]);

        expect(run.state.pending.map((item: { readonly key: string }): string => item.key)).toEqual(['spending.transactions']);
        expect(texts(run.log.slice(-3, -1))).toEqual([
            'person: Concluir agora',
            'vera: Fechado. A IA fica desligada; dá para ligar quando quiser em Configurações › Dados e privacidade.'
        ]);
    });

    it('"Concluir agora" antes do passo da IA avisa da pendência e de onde ligar a IA', () => {
        const run: Run = play(true, [ONLY_SPENDING, { type: 'FINISH_NOW' }]);
        const asked: number = run.log.findIndex((message: ScriptMessage): boolean => message.text === 'Concluir agora');
        const closing: ScriptMessage | undefined = run.log[asked + 1];

        expect(closing?.text).toBe(
            'Fechado. Concluí com o que já temos; o que faltou fica como pendência no painel, e você pode me chamar para seguir quando quiser. ' +
                'A IA fica desligada; dá para ligar quando quiser em Configurações › Dados e privacidade.'
        );
    });

    it('AI_CONSENT fora do passo responde 409', () => {
        const run: Run = play(true, [ONLY_SPENDING]);

        expect(() => ONBOARDING_SCRIPT.reduce(run.state, ALLOW)).toThrow(OnboardingActionOutOfStepError);
    });

    it('dar a permissão não conta como dado novo para a fala de quanto tempo você se sustenta', () => {
        const run: Run = play(true, [ONLY_SPENDING, SPENDING_LATER, NO_GOAL]);
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(run.state, ALLOW);

        expect(wroteDataIn(ALLOW, turn)).toBe(false);
    });
});
