import { describe, expect, it } from 'vitest';
import { conversationActionBodySchema } from '../validation/onboarding-conversation.schemas';
import { scriptActionOf } from './script-action.mapper';

const ROW = { status: 'ready', product: 'PETR4', institution: null, amountCents: 500001, currency: 'BRL' } as const;
const TYPE: string = 'CONFIRM_POSITIONS';

describe('confirmação de saldos pelo contrato da conversa', () => {
    it('aceita a correção em centavos e descarta a classe que veio do cliente', () => {
        const body = conversationActionBodySchema.parse({ type: TYPE, positions: [{ ...ROW, classKey: 'fii' }] });
        expect(scriptActionOf(body)).toEqual({ type: TYPE, positions: [ROW] });
    });
    it('recusa lote vazio, incompleto, fracionário ou com linhas ainda sem correção', () => {
        for (const positions of [
            undefined,
            [],
            [ROW, { ...ROW, product: null }],
            [{ ...ROW, amountCents: 1.2 }],
            [{ ...ROW, status: 'ambiguous' }],
            [{ ...ROW, status: 'unrecognized' }]
        ]) {
            expect(conversationActionBodySchema.safeParse({ type: TYPE, positions }).success).toBe(false);
        }
    });
});
