import { describe, expect, it } from 'vitest';
import { sameInstitution, suggestAccount, SuggestionCandidate } from './account-suggestion';

const ITAU: SuggestionCandidate = { id: 'a1', kind: 'checking', institutionName: 'Itaú', numberLast4: '5678' };
const NUBANK: SuggestionCandidate = { id: 'a2', kind: 'checking', institutionName: 'Nubank', numberLast4: '4321' };
const ITAU_CARD: SuggestionCandidate = { id: 'a4', kind: 'credit_card', institutionName: 'Itaú', numberLast4: '1111' };
const BB: SuggestionCandidate = { id: 'a6', kind: 'checking', institutionName: 'BB', numberLast4: '2222' };
const BBVA: SuggestionCandidate = { id: 'a7', kind: 'checking', institutionName: 'BBVA', numberLast4: '2222' };

describe('sameInstitution', () => {
    it('casa nome igual de qualquer tamanho (como BB) e exige pelo menos 3 letras só na comparação parcial', () => {
        expect(sameInstitution('BB', 'bb')).toBe(true);
        expect(sameInstitution('C6', 'C6')).toBe(true);
        expect(sameInstitution('BB', 'BBVA')).toBe(false);
        expect(sameInstitution('XP', 'XP Investimentos')).toBe(false);
        expect(sameInstitution('Itaú', 'Itaú Unibanco')).toBe(true);
        expect(sameInstitution('NU PAGAMENTOS S.A.', 'Nubank')).toBe(true);
        expect(sameInstitution('Nubank', 'Nu Pagamentos S.A. - Instituição de Pagamento')).toBe(true);
        expect(sameInstitution('NU PAGAMENTOS S.A.', 'Itaú')).toBe(false);
        expect(sameInstitution('', '')).toBe(false);
        expect(sameInstitution('---', '---')).toBe(false);
    });
});

describe('suggestAccount', () => {
    it('casa pelos 4 últimos dígitos e pela instituição, sem diferenciar acento e caixa', () => {
        expect(suggestAccount({ institution: 'ITAU', numberLast4: '5678' }, [NUBANK, ITAU])).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú Unibanco', numberLast4: '5678' }, [ITAU])).toBe('a1');
        expect(suggestAccount({ institution: 'BB', numberLast4: '2222' }, [BBVA, BB])).toBe('a6');
    });

    it('respeita o tipo do extrato quando informado: fatura, corrente e poupança não se misturam', () => {
        const itauCardSameLast4: SuggestionCandidate = { id: 'a8', kind: 'credit_card', institutionName: 'Itaú', numberLast4: '5678' };
        const itauSavings: SuggestionCandidate = { id: 'a10', kind: 'savings', institutionName: 'Itaú', numberLast4: '5678' };

        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [ITAU], 'credit_card')).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [itauCardSameLast4], 'checking')).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [ITAU], 'savings')).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [itauSavings], 'checking')).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [ITAU, itauSavings], 'savings')).toBe('a10');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, ITAU_CARD], 'credit_card')).toBe('a4');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, ITAU_CARD], 'checking')).toBe('a1');
    });

    it('prefere a conta do mesmo tipo e usa conta antiga gravada como other só na falta dela', () => {
        const itauOther: SuggestionCandidate = { id: 'a9', kind: 'other', institutionName: 'Itaú', numberLast4: '5678' };
        const secondOther: SuggestionCandidate = { id: 'a11', kind: 'other', institutionName: 'Itaú', numberLast4: '9999' };

        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [itauOther], 'credit_card')).toBe('a9');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [itauOther], 'credit_card')).toBe('a9');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, itauOther], 'credit_card')).toBe('a9');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, itauOther], 'checking')).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU_CARD, itauOther], 'credit_card')).toBe('a4');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [itauOther, secondOther], 'credit_card')).toBeNull();
    });

    it('dá nulo quando não há casamento', () => {
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '0000' }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: 'Bradesco', numberLast4: '5678' }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [])).toBeNull();
    });

    it('dá nulo no empate', () => {
        const twin: SuggestionCandidate = { ...ITAU, id: 'a3' };

        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [ITAU, twin])).toBeNull();
    });

    it('tipo desconhecido sugere a única conta do banco, inclusive quando é cartão', () => {
        expect(suggestAccount({ institution: 'Itaú Unibanco', numberLast4: null }, [NUBANK, ITAU])).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [{ ...ITAU, numberLast4: null }])).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU_CARD])).toBe('a4');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '1111' }, [ITAU_CARD])).toBe('a4');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU_CARD], 'other')).toBe('a4');
    });

    it('banco com mais de um tipo e tipo desconhecido fica sem sugestão, salvo final do número igual', () => {
        const savings: SuggestionCandidate = { ...ITAU, id: 'a5', kind: 'savings', numberLast4: '9999' };

        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [NUBANK, ITAU, ITAU_CARD])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, ITAU_CARD], 'other')).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, savings])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '1111' }, [ITAU, ITAU_CARD])).toBe('a4');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [ITAU, ITAU_CARD])).toBe('a1');
        expect(suggestAccount({ institution: 'Bradesco', numberLast4: null }, [ITAU])).toBeNull();
    });

    it('dá nulo sem dica ou sem instituição para comparar', () => {
        expect(suggestAccount(null, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: null, numberLast4: '5678' }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: null, numberLast4: null }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [{ ...ITAU, institutionName: null }])).toBeNull();
    });
});
