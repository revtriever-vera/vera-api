import { describe, expect, it } from 'vitest';
import { ManualExpenseView, dayLabel, manualProposalSummary, manualRecordedText } from './manual-expense-texts';

const TODAY: string = '2026-11-28';
const VIEW: ManualExpenseView = { amountMinor: 8000, description: 'Mercado', categoryLabel: 'Mercado', date: TODAY };

describe('dayLabel', () => {
    it('hoje, ontem e, antes disso, o dia da semana com a data', () => {
        expect(dayLabel(TODAY, TODAY, 'pt-BR')).toBe('hoje');
        expect(dayLabel('2026-11-27', TODAY, 'pt-BR')).toBe('ontem');
        expect(dayLabel('2026-11-20', TODAY, 'pt-BR')).toBe('sex 20/11');
        expect(dayLabel(TODAY, TODAY, 'en')).toBe('today');
        expect(dayLabel('2026-11-27', TODAY, 'en')).toBe('yesterday');
        expect(dayLabel('2026-11-20', TODAY, 'en')).toBe('Fri 11/20');
    });
});

describe('textos do lançamento à mão', () => {
    it('a proposta mostra valor, descrição, categoria, dia e a conta Dinheiro', () => {
        expect(manualProposalSummary(VIEW, TODAY, 'pt-BR')).toBe('Lançar R$ 80,00 em Mercado (Mercado), hoje, na conta Dinheiro?');
        expect(manualProposalSummary({ ...VIEW, categoryLabel: null, date: '2026-11-27', amountMinor: 3250 }, TODAY, 'en')).toBe(
            'Log R$32.50 for Mercado, yesterday, in the Cash account?'
        );
    });

    it('sem categoria a proposta não mostra parênteses', () => {
        expect(manualProposalSummary({ ...VIEW, categoryLabel: null }, TODAY, 'pt-BR')).toBe(
            'Lançar R$ 80,00 em Mercado, hoje, na conta Dinheiro?'
        );
    });

    it('a resposta depois de confirmar diz o que foi lançado', () => {
        expect(manualRecordedText(VIEW, TODAY, 'pt-BR')).toBe('Lançado: R$ 80,00 em Mercado, hoje.');
        expect(manualRecordedText(VIEW, '2026-11-29', 'en')).toBe('Logged: R$80.00 for Mercado, yesterday.');
    });
});

it('mantém a data da proposta e do resultado do app em inglês', () => {
    expect(manualProposalSummary(VIEW, null, 'en')).toContain('11/28/2026');
    expect(manualRecordedText(VIEW, null, 'en')).toContain('11/28/2026');
});
