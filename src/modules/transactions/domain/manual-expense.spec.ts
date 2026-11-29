import { describe, expect, it } from 'vitest';
import { ManualExpenseCheck, checkManualExpense, displayDescription, manualExternalIdOf } from './manual-expense';

const TODAY: string = '2026-11-28';

describe('checkManualExpense', () => {
    it('valor em reais vira centavos e a data padrão é hoje', () => {
        expect(checkManualExpense(80, undefined, TODAY)).toEqual({ ok: true, amountMinor: 8000, date: TODAY });
        expect(checkManualExpense(32.5, '2026-11-27', TODAY)).toEqual({ ok: true, amountMinor: 3250, date: '2026-11-27' });
    });

    it.each([0, -10, 0.001])('valor %s é recusado como não positivo', (amount: number) => {
        expect(checkManualExpense(amount, undefined, TODAY)).toEqual({
            ok: false,
            refusal: { status: 'invalid_amount', reason: 'not_positive' }
        });
    });

    it('R$ 1.000.000,00 passa e um centavo acima é recusado', () => {
        expect(checkManualExpense(1_000_000, undefined, TODAY).ok).toBe(true);
        expect(checkManualExpense(1_000_000.01, undefined, TODAY)).toEqual({
            ok: false,
            refusal: { status: 'invalid_amount', reason: 'too_large' }
        });
    });

    it('data no futuro é recusada', () => {
        expect(checkManualExpense(10, '2026-11-29', TODAY)).toEqual({ ok: false, refusal: { status: 'invalid_date', reason: 'future' } });
    });

    it('90 dias atrás passa e 91 é recusado', () => {
        expect(checkManualExpense(10, '2026-08-30', TODAY).ok).toBe(true);
        const old: ManualExpenseCheck = checkManualExpense(10, '2026-08-29', TODAY);
        expect(old).toEqual({ ok: false, refusal: { status: 'invalid_date', reason: 'too_old' } });
    });

    it('data que não existe é recusada', () => {
        expect(checkManualExpense(10, '2026-02-30', TODAY)).toEqual({
            ok: false,
            refusal: { status: 'invalid_date', reason: 'malformed' }
        });
    });
});

describe('displayDescription e externalId', () => {
    it('apara, junta espaços e põe a primeira letra em maiúscula', () => {
        expect(displayDescription('  mercado   do  bairro ')).toBe('Mercado do bairro');
        expect(displayDescription('ônibus')).toBe('Ônibus');
    });

    it('o externalId sai da proposta, com o provedor manual', () => {
        expect(manualExternalIdOf('0199c3a0-1111-7c52-9d0e-3f6a1b2c4d5e')).toBe('manual:0199c3a0-1111-7c52-9d0e-3f6a1b2c4d5e');
    });
});
