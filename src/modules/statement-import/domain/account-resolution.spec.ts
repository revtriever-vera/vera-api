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

        expect(result).toEqual({ kind: 'existing', account: ITAU, fillLast4: null });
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

    it('respeita o tipo do extrato em todos os caminhos: fatura nunca entra em conta corrente nem o contrário, mesmo com o mesmo final', () => {
        expect(resolveAccount({ institution: 'Itaú', numberLast4: '5678' }, 'credit_card', 'BRL', [ITAU])).toEqual({ kind: 'create' });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'checking', 'BRL', [NUBANK])).toEqual({ kind: 'create' });
        expect(resolveAccount({ institution: null, numberLast4: '5678' }, 'credit_card', 'BRL', [ITAU])).toEqual({ kind: 'create' });
        expect(resolveAccount(null, 'credit_card', 'BRL', [ITAU])).toEqual({ kind: 'create' });
        expect(resolveAccount(null, 'checking', 'BRL', [NUBANK])).toEqual({ kind: 'create' });
    });

    it('conta guardada como other não casa em silêncio quando o extrato identifica o tipo: pede a escolha', () => {
        const itauOther: AccountCandidate = account('itau-other', {
            kind: 'other',
            institutionName: 'Itaú',
            numberLast4: '5678'
        });
        const nubankOtherNoLast4: AccountCandidate = account('nu-other', {
            kind: 'other',
            institutionName: 'Nubank',
            numberLast4: null
        });

        expect(resolveAccount({ institution: 'Itaú', numberLast4: '5678' }, 'checking', 'BRL', [itauOther])).toEqual({
            kind: 'ambiguous',
            candidates: [itauOther]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'credit_card', 'BRL', [nubankOtherNoLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [nubankOtherNoLast4]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: null }, 'credit_card', 'BRL', [nubankOtherNoLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [nubankOtherNoLast4]
        });
        expect(resolveAccount(null, 'checking', 'BRL', [itauOther])).toEqual({
            kind: 'ambiguous',
            candidates: [itauOther]
        });
    });

    it('corrente e poupança são tipos diferentes: não casa em silêncio nem completa o final, pede escolha', () => {
        const itauSavingsNoLast4: AccountCandidate = account('itau-poup-null', {
            kind: 'savings',
            institutionName: 'Itaú',
            numberLast4: null
        });
        const itauCheckingNoLast4: AccountCandidate = account('itau-cc-null', {
            kind: 'checking',
            institutionName: 'Itaú',
            numberLast4: null
        });

        expect(resolveAccount({ institution: 'Itaú', numberLast4: '5678' }, 'savings', 'BRL', [ITAU])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU]
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: '9999' }, 'checking', 'BRL', [ITAU_SAVINGS])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU_SAVINGS]
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: '5678' }, 'checking', 'BRL', [itauSavingsNoLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [itauSavingsNoLast4]
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: '9999' }, 'savings', 'BRL', [itauCheckingNoLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [itauCheckingNoLast4]
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: '9999' }, 'savings', 'BRL', [itauSavingsNoLast4])).toEqual({
            kind: 'existing',
            account: itauSavingsNoLast4,
            fillLast4: '9999'
        });
    });

    it('conta já gravada como NU PAGAMENTOS S.A. casa com Nubank', () => {
        const legacyNubank: AccountCandidate = account('nu-legacy', {
            kind: 'credit_card',
            institutionName: 'NU PAGAMENTOS S.A.',
            numberLast4: '4321'
        });

        expect(resolveAccount({ institution: 'Nubank', numberLast4: null }, 'credit_card', 'BRL', [legacyNubank])).toEqual({
            kind: 'existing',
            account: legacyNubank,
            fillLast4: null
        });
    });

    it('uma só conta do mesmo banco e tipo sem final guardado recebe o arquivo com final e sinaliza fillLast4', () => {
        const nubankCardNoLast4: AccountCandidate = account('nu-card', {
            kind: 'credit_card',
            institutionName: 'Nubank',
            numberLast4: null
        });
        const secondNoLast4: AccountCandidate = account('nu-card-2', {
            kind: 'credit_card',
            institutionName: 'Nubank',
            numberLast4: null
        });

        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'credit_card', 'BRL', [nubankCardNoLast4])).toEqual({
            kind: 'existing',
            account: nubankCardNoLast4,
            fillLast4: '4321'
        });
        expect(
            resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'credit_card', 'BRL', [nubankCardNoLast4, secondNoLast4])
        ).toEqual({
            kind: 'ambiguous',
            candidates: [nubankCardNoLast4, secondNoLast4]
        });
    });

    it('quando nenhuma conta casa pelo banco mas há conta compatível sem banco guardado, pede escolha em vez de criar outra', () => {
        const unnamedOther: AccountCandidate = account('unnamed-other', {
            kind: 'other',
            institutionName: null,
            numberLast4: null
        });
        const unnamedChecking: AccountCandidate = account('unnamed-checking', {
            kind: 'checking',
            institutionName: null,
            numberLast4: null
        });

        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'credit_card', 'BRL', [unnamedOther])).toEqual({
            kind: 'ambiguous',
            candidates: [unnamedOther]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: null }, 'credit_card', 'BRL', [unnamedOther])).toEqual({
            kind: 'ambiguous',
            candidates: [unnamedOther]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, 'credit_card', 'BRL', [unnamedChecking])).toEqual({
            kind: 'create'
        });
    });

    it('nome de banco curto casa por igualdade (BB) sem casar parcialmente com nome maior (BBVA)', () => {
        const bb: AccountCandidate = account('bb', { kind: 'checking', institutionName: 'BB', numberLast4: '1234' });
        const bbva: AccountCandidate = account('bbva', { kind: 'checking', institutionName: 'BBVA', numberLast4: '1234' });

        expect(resolveAccount({ institution: 'BB', numberLast4: '1234' }, 'checking', 'BRL', [bbva, bb])).toEqual({
            kind: 'existing',
            account: bb,
            fillLast4: null
        });
        expect(resolveAccount({ institution: 'BB', numberLast4: '1234' }, 'checking', 'BRL', [bbva])).toEqual({ kind: 'create' });
    });

    it('só com instituição, usa o tipo do extrato quando ele existe e pede escolha quando há empate', () => {
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, 'checking', 'BRL', [ITAU, ITAU_CARD])).toEqual({
            kind: 'existing',
            account: ITAU,
            fillLast4: null
        });
        expect(resolveAccount({ institution: 'Itaú', numberLast4: null }, 'credit_card', 'BRL', [ITAU, ITAU_CARD])).toEqual({
            kind: 'existing',
            account: ITAU_CARD,
            fillLast4: null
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
            account: ITAU,
            fillLast4: null
        });
        expect(resolveAccount({ institution: null, numberLast4: '5678' }, null, 'BRL', [ITAU, sameLast4])).toEqual({
            kind: 'ambiguous',
            candidates: [ITAU, sameLast4]
        });
    });

    it('tipo desconhecido nunca escolhe cartão sozinho: pede a escolha em todos os caminhos', () => {
        expect(resolveAccount({ institution: 'Nubank', numberLast4: null }, null, 'BRL', [NUBANK])).toEqual({
            kind: 'ambiguous',
            candidates: [NUBANK]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: '4321' }, null, 'BRL', [NUBANK])).toEqual({
            kind: 'ambiguous',
            candidates: [NUBANK]
        });
        expect(resolveAccount({ institution: 'Nubank', numberLast4: null }, 'other', 'BRL', [NUBANK])).toEqual({
            kind: 'ambiguous',
            candidates: [NUBANK]
        });
        expect(resolveAccount({ institution: null, numberLast4: '4321' }, null, 'BRL', [NUBANK])).toEqual({
            kind: 'ambiguous',
            candidates: [NUBANK]
        });
    });

    it('sem identificação de conta: cria se não há conta, usa a única possível fora cartão e pede escolha com cartão ou mais de uma', () => {
        expect(resolveAccount(null, null, null, [CASH, SAMPLE])).toEqual({ kind: 'create' });
        expect(resolveAccount(null, null, null, [CASH, SAMPLE, ITAU])).toEqual({
            kind: 'existing',
            account: ITAU,
            fillLast4: null
        });
        expect(resolveAccount(null, null, null, [CASH, SAMPLE, NUBANK])).toEqual({
            kind: 'ambiguous',
            candidates: [NUBANK]
        });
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
