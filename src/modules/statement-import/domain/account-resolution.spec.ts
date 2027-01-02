import { describe, expect, it } from 'vitest';
import { AccountCandidate, resolveAccount, toAccountOption } from './account-resolution';

function account(id: string, overrides: Partial<AccountCandidate> = {}): AccountCandidate {
    return {
        id,
        name: `Conta ${id}`,
        kind: 'checking',
        institutionName: 'Itaú',
        numberLast4: '5678',
        currency: 'BRL',
        isSample: false,
        ...overrides
    };
}

const ITAU: AccountCandidate = account('itau', { name: 'Itaú', kind: 'checking', institutionName: 'Itaú', numberLast4: '5678' });
const ITAU_SAVINGS: AccountCandidate = account('itau-poup', {
    name: 'Itaú Poupança',
    kind: 'savings',
    institutionName: 'Itaú',
    numberLast4: '9999'
});
const ITAU_CARD: AccountCandidate = account('itau-card', {
    name: 'Itaú Cartão',
    kind: 'credit_card',
    institutionName: 'Itaú',
    numberLast4: '1111'
});
const NUBANK: AccountCandidate = account('nubank', {
    name: 'Nubank Cartão',
    kind: 'credit_card',
    institutionName: 'Nubank',
    numberLast4: '4321'
});
const CASH: AccountCandidate = account('cash', { name: 'Dinheiro', kind: 'cash', institutionName: null, numberLast4: null });
const SAMPLE: AccountCandidate = account('sample', {
    name: 'Exemplo',
    kind: 'checking',
    institutionName: 'Itaú',
    numberLast4: '5678',
    isSample: true
});

describe('resolveAccount', () => {
    it('usa a conta existente que casa por instituição e final do número, ignorando amostra e carteira em dinheiro', () => {
        const accounts: AccountCandidate[] = [CASH, SAMPLE, NUBANK, ITAU];
        const result = resolveAccount({ institution: 'ITAU UNIBANCO', numberLast4: '5678' }, 'checking', 'BRL', accounts);

        expect(result).toEqual({ kind: 'existing', account: ITAU });
    });

    it('cria conta nova quando o arquivo identifica outra instituição ou outro final que ainda não existe', () => {
        const bradesco = resolveAccount({ institution: 'Bradesco', numberLast4: '7777' }, 'checking', 'BRL', [ITAU, NUBANK]);
        const otherDigits = resolveAccount({ institution: 'Itaú', numberLast4: '0000' }, 'checking', 'BRL', [ITAU]);

        expect(bradesco).toEqual({ kind: 'create' });
        expect(otherDigits).toEqual({ kind: 'create' });
    });

    it('pede escolha quando mais de uma conta casa com a identificação do arquivo', () => {
        const twin: AccountCandidate = account('itau-2', { name: 'Itaú 2', institutionName: 'Itaú', numberLast4: '5678' });

        expect(resolveAccount({ institution: 'Itaú', numberLast4: '5678' }, 'checking', 'BRL', [ITAU, twin])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU, twin]
        });
    });

    it('só com instituição, usa o tipo do extrato quando ele existe e pede escolha quando há empate', () => {
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, 'checking', 'BRL', [ITAU, ITAU_CARD])).toEqual({
            kind: 'existing',
            account: ITAU
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, 'credit_card', 'BRL', [ITAU, ITAU_CARD])).toEqual({
            kind: 'existing',
            account: ITAU_CARD
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, null, 'BRL', [ITAU, ITAU_CARD])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU, ITAU_CARD]
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, 'checking', 'BRL', [ITAU, ITAU_SAVINGS])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU, ITAU_SAVINGS]
        });
    });

    it('só com os últimos 4 dígitos, casa a única conta com esse final ou pede escolha no empate', () => {
        const sameLast4: AccountCandidate = account('other', { institutionName: 'Bradesco', numberLast4: '5678' });

        expect(resolveAccount({ institution: null, numberLast4: '5678' }, null, 'BRL', [ITAU, NUBANK])).toEqual({
            kind: 'existing',
            account: ITAU
        });
        expect(resolveAccount({ institution: null, numberLast4: '5678' }, null, 'BRL', [ITAU, sameLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU, sameLast4]
        });
    });

    it('sem identificação de conta: cria se não há conta, usa a única possível e pede escolha com mais de uma', () => {
        expect(resolveAccount(null, null, null, [CASH, SAMPLE])).toEqual({ kind: 'create' });
        expect(resolveAccount(null, null, null, [CASH, SAMPLE, NUBANK])).toEqual({ kind: 'existing', account: NUBANK });
        expect(resolveAccount(null, null, null, [ITAU, NUBANK])).toEqual({ kind: 'ambiguous', candidates: [ITAU, NUBANK] });
        expect(resolveAccount({ institution: null, numberLast4: null }, null, 'USD', [ITAU])).toEqual({ kind: 'create' });
    });

    it('monta a opção de conta para a resposta de escolha sem vazar flags internas', () => {
        expect(toAccountOption(ITAU)).toEqual({
            id: 'itau',
            name: 'Itaú',
            kind: 'checking',
            institutionName: 'Itaú',
            numberLast4: '5678',
            currency: 'BRL'
        });
    });
});
