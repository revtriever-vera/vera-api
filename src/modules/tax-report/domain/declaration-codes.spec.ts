import { describe, expect, it } from 'vitest';
import { codesFromOf, codesTableFor, declarationCodeOf, DECLARATION_CODES } from './declaration-codes';
import { DeclarationCodesTable, ReportedAsset } from './tax-report.types';

function asset(kind: ReportedAsset['kind'], etfClass: ReportedAsset['etfClass'] = null): ReportedAsset {
    return { id: 'asset', symbol: 'X', name: 'X', kind, currency: 'BRL', issuerCnpj: null, etfClass };
}

const TABLE_2026: DeclarationCodesTable = DECLARATION_CODES[0];

describe('declaration codes', () => {
    it('gives each kind its group and code in Bens e Direitos, as checked for 2026', () => {
        expect(
            [
                asset('stock'),
                asset('fii'),
                asset('bdr'),
                asset('etf', 'variable_income'),
                asset('etf', 'fixed_income'),
                asset('etf', null)
            ].map((item: ReportedAsset) => declarationCodeOf(item, TABLE_2026))
        ).toEqual([
            { group: '03', code: '01' },
            { group: '07', code: '03' },
            { group: '04', code: '04' },
            { group: '07', code: '06' },
            { group: '07', code: '08' },
            null
        ]);
    });

    it('says the 2025 report uses codes checked for its own exercise', () => {
        expect(codesFromOf(2025, codesTableFor(2025))).toEqual({ exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2026 });
    });

    it('repeats the 2026 codes for exercise 2027, which says they were not checked for it', () => {
        expect(codesFromOf(2026, codesTableFor(2026))).toEqual({ exercise: 2026, checkedOn: '2026-11-28', declarationExercise: 2027 });
    });

    it('picks the latest table up to the exercise, and the earliest one before any table', () => {
        const tables: [DeclarationCodesTable, ...DeclarationCodesTable[]] = [
            { ...TABLE_2026, exercise: 2028, checkedOn: '2028-03-20' },
            TABLE_2026,
            { ...TABLE_2026, exercise: 2030, checkedOn: '2030-03-20' }
        ];

        expect([2023, 2026, 2027, 2028, 2031].map((year: number) => codesTableFor(year, tables).exercise)).toEqual([
            2026, 2026, 2028, 2028, 2030
        ]);
    });
});
