import { describe, expect, it } from 'vitest';
import { ONBOARDING_SCRIPT } from './onboarding-steps';
import { SustainCue, SustainSpeech, sustainMomentOf, withSustainSpeech, wroteDataIn } from './script-sustain';
import { ScriptMessage, ScriptState, ScriptTurn } from './script.types';

const CHIPS: ScriptMessage['payload'] = { chips: [{ id: 'goal.10', label: '10%', action: { type: 'GOAL', goalBps: 1000 } }] };

const FULL: SustainSpeech = {
    told: 'full',
    paragraphs: [
        'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900.',
        'A conta: R$ 372.000 × 4% ao ano ÷ 12.'
    ],
    summary: 'Seus investimentos já sustentam 17% dos seus gastos: R$ 1.240 por mês de R$ 6.900.'
};

const PARTIAL: SustainSpeech = { told: 'partial', paragraphs: ['Seus investimentos sustentam R$ 1.240 por mês.'], summary: null };

function stateOf(patch: Partial<ScriptState> = {}): ScriptState {
    return { ...ONBOARDING_SCRIPT.initial('Ana').state, ...patch };
}

function turnOf(state: ScriptState, messages: readonly ScriptMessage[]): ScriptTurn {
    return { state, messages, effects: [] };
}

const SAVED: ScriptMessage = { role: 'vera', text: 'Li 4 transações e salvei em Itaú.', payload: {} };
const NEXT: ScriptMessage = { role: 'vera', text: 'Quanto você quer guardar por mês?', payload: CHIPS };

describe('fala do sustento no roteiro', () => {
    it('depois de gravar dados, a fala entra antes da pergunta da etapa seguinte, que continua com os botões, e o estado guarda que foi dita', () => {
        const cue: SustainCue = { before: stateOf(), wrote: true };
        const turn: ScriptTurn = turnOf(stateOf(), [SAVED, NEXT]);

        const said: ScriptTurn = withSustainSpeech(turn, sustainMomentOf(cue, turn), FULL);

        expect(said.messages.map((message: ScriptMessage): string => message.text)).toEqual([
            SAVED.text,
            FULL.paragraphs.join('\n\n'),
            NEXT.text
        ]);
        expect(said.messages[1]?.payload).toEqual({});
        expect(said.messages.at(-1)?.payload).toEqual(CHIPS);
        expect(said.state.sustainTold).toBe('full');
    });

    it('sem botões no fim do turno, a fala vai para o fim', () => {
        const turn: ScriptTurn = turnOf(stateOf(), [SAVED]);

        const said: ScriptTurn = withSustainSpeech(turn, { speech: true, summary: false }, PARTIAL);

        expect(said.messages.at(-1)?.text).toBe(PARTIAL.paragraphs[0]);
        expect(said.state.sustainTold).toBe('partial');
    });

    it('quando o que foi salvo e a pergunta seguinte são uma fala só, a fala do sustento vem depois e leva os botões', () => {
        const savedAndAsked: ScriptMessage = { role: 'vera', text: 'Li 4 transações. 2 ficaram sem categoria.', payload: CHIPS };
        const turn: ScriptTurn = turnOf(stateOf(), [{ role: 'person', text: 'itau.ofx', payload: {} }, savedAndAsked]);

        const said: ScriptTurn = withSustainSpeech(turn, { speech: true, summary: false }, FULL);

        expect(said.messages.map((message: ScriptMessage): string => message.text)).toEqual([
            'itau.ofx',
            savedAndAsked.text,
            FULL.paragraphs.join('\n\n')
        ]);
        expect(said.messages[1]?.payload).toEqual({});
        expect(said.messages[2]?.payload).toEqual(CHIPS);
    });

    it('uma vez por conversa: depois da fala completa nenhuma outra; a metade pode virar a completa uma vez', () => {
        const told: ScriptState = stateOf({ sustainTold: 'full' });
        const half: ScriptState = stateOf({ sustainTold: 'partial' });

        expect(sustainMomentOf({ before: told, wrote: true }, turnOf(told, [NEXT])).speech).toBe(false);
        expect(withSustainSpeech(turnOf(half, [NEXT]), { speech: true, summary: false }, PARTIAL).messages).toEqual([NEXT]);
        expect(withSustainSpeech(turnOf(half, [NEXT]), { speech: true, summary: false }, FULL).state.sustainTold).toBe('full');
    });

    it('sem dado gravado no turno, ou sem frase do sustento, nada muda', () => {
        const turn: ScriptTurn = turnOf(stateOf(), [SAVED, NEXT]);

        expect(sustainMomentOf({ before: stateOf(), wrote: false }, turn)).toEqual({ speech: false, summary: false });
        expect(withSustainSpeech(turn, { speech: true, summary: true }, null)).toBe(turn);
    });

    it('ao concluir, o resumo ganha a linha do sustento logo acima do cartão de resumo; com a metade, não', () => {
        const done: ScriptState = stateOf({ status: 'done', step: 'done', sustainTold: 'full' });
        const closing: ScriptMessage = { role: 'vera', text: 'Pronto, sua conta está montada.', payload: { card: { type: 'summary' } } };
        const turn: ScriptTurn = turnOf(done, [SAVED, closing]);
        const moment = sustainMomentOf({ before: stateOf({ sustainTold: 'full' }), wrote: false }, turn);

        const said: ScriptTurn = withSustainSpeech(turn, moment, FULL);

        expect(moment).toEqual({ speech: false, summary: true });
        expect(said.messages.map((message: ScriptMessage): string => message.text)).toEqual([SAVED.text, closing.text, FULL.summary]);
        expect(said.messages.at(-1)?.payload).toEqual({ card: { type: 'summary' } });
        expect(withSustainSpeech(turn, moment, PARTIAL)).toBe(turn);
        expect(sustainMomentOf({ before: done, wrote: false }, turn).summary).toBe(false);
    });

    it('a fala completa no turno que conclui não repete a linha no resumo', () => {
        const done: ScriptState = stateOf({ status: 'done', step: 'done' });
        const closing: ScriptMessage = { role: 'vera', text: 'Pronto.', payload: { card: { type: 'summary' } } };
        const turn: ScriptTurn = turnOf(done, [closing]);

        const said: ScriptTurn = withSustainSpeech(turn, sustainMomentOf({ before: stateOf(), wrote: true }, turn), FULL);

        expect(said.messages.map((message: ScriptMessage): string => message.text)).toEqual([closing.text, FULL.paragraphs.join('\n\n')]);
    });

    it('grava dados: efeito no turno ou ação que salvou fora do roteiro', () => {
        const plain: ScriptTurn = turnOf(stateOf(), []);
        const effect: ScriptTurn = { ...plain, effects: [{ type: 'portfolioImport', previewId: 'p-1' }] };

        expect(wroteDataIn({ type: 'CONFIRM_STATEMENT' }, plain)).toBe(true);
        expect(wroteDataIn({ type: 'BANK_FIXED', issuer: 'Banco' }, plain)).toBe(true);
        expect(wroteDataIn({ type: 'BANK_CONNECTED' }, plain)).toBe(true);
        expect(wroteDataIn({ type: 'CONFIRM_IMPORT' }, effect)).toBe(true);
        expect(wroteDataIn({ type: 'EXPLAIN' }, plain)).toBe(false);
    });
});
