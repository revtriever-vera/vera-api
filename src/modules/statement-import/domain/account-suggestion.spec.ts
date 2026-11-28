import { describe, expect, it } from 'vitest';
import { suggestAccount, SuggestionCandidate } from './account-suggestion';

const ITAU: SuggestionCandidate = { id: 'a1', kind: 'checking', institutionName: 'Itaú', numberLast4: '5678' };
const NUBANK: SuggestionCandidate = { id: 'a2', kind: 'checking', institutionName: 'Nubank', numberLast4: '4321' };
const ITAU_CARD: SuggestionCandidate = { id: 'a4', kind: 'credit_card', institutionName: 'Itaú', numberLast4: '1111' };

describe('suggestAccount', () => {
    it('casa pelos 4 últimos dígitos e pela instituição, sem diferenciar acento e caixa', () => {
        expect(suggestAccount({ institution: 'ITAU', numberLast4: '5678' }, [NUBANK, ITAU])).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú Unibanco', numberLast4: '5678' }, [ITAU])).toBe('a1');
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

    it('sem os últimos dígitos no arquivo, casa a única conta bancária da mesma instituição, fora os cartões', () => {
        expect(suggestAccount({ institution: 'Itaú Unibanco', numberLast4: null }, [NUBANK, ITAU, ITAU_CARD])).toBe('a1');
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [{ ...ITAU, numberLast4: null }])).toBe('a1');
    });

    it('sem os últimos dígitos, dá nulo quando há mais de uma conta bancária da instituição ou só o cartão', () => {
        const savings: SuggestionCandidate = { ...ITAU, id: 'a5', kind: 'savings', numberLast4: '9999' };

        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU, savings])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: null }, [ITAU_CARD])).toBeNull();
        expect(suggestAccount({ institution: 'Bradesco', numberLast4: null }, [ITAU])).toBeNull();
    });

    it('dá nulo sem dica ou sem instituição para comparar', () => {
        expect(suggestAccount(null, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: null, numberLast4: '5678' }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: null, numberLast4: null }, [ITAU])).toBeNull();
        expect(suggestAccount({ institution: 'Itaú', numberLast4: '5678' }, [{ ...ITAU, institutionName: null }])).toBeNull();
    });
});
