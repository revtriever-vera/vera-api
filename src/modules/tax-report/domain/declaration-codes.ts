import { CodesFrom, DeclarationCode, DeclarationCodesTable, ETF_CLASSES, REPORTED_ASSET_KINDS, ReportedAsset } from './tax-report.types';

export type CodesTables = readonly [DeclarationCodesTable, ...DeclarationCodesTable[]];

export const DECLARATION_CODES: CodesTables = [
    {
        exercise: 2026,
        checkedOn: '2026-11-28',
        stock: { group: '03', code: '01' },
        fii: { group: '07', code: '03' },
        bdr: { group: '04', code: '04' },
        variableIncomeEtf: { group: '07', code: '06' },
        fixedIncomeEtf: { group: '07', code: '08' },
        income: { dividend: '09', jcp: '10', fiiIncome: '99' }
    }
];

export function declarationExerciseOf(year: number): number {
    return year + 1;
}

export function codesTableFor(year: number, tables: CodesTables = DECLARATION_CODES): DeclarationCodesTable {
    const exercise: number = declarationExerciseOf(year);
    return tables.reduce(
        (chosen: DeclarationCodesTable, table: DeclarationCodesTable): DeclarationCodesTable =>
            closer(table, chosen, exercise) ? table : chosen,
        tables[0]
    );
}

function closer(candidate: DeclarationCodesTable, chosen: DeclarationCodesTable, exercise: number): boolean {
    if (candidate.exercise > exercise) {
        return chosen.exercise > exercise && candidate.exercise < chosen.exercise;
    }
    return chosen.exercise > exercise || candidate.exercise > chosen.exercise;
}

export function codesFromOf(year: number, table: DeclarationCodesTable): CodesFrom {
    return { exercise: table.exercise, checkedOn: table.checkedOn, declarationExercise: declarationExerciseOf(year) };
}

function etfCodeOf(asset: ReportedAsset, table: DeclarationCodesTable): DeclarationCode | null {
    if (asset.etfClass === null) {
        return null;
    }
    return asset.etfClass === ETF_CLASSES.fixedIncome ? table.fixedIncomeEtf : table.variableIncomeEtf;
}

export function declarationCodeOf(asset: ReportedAsset, table: DeclarationCodesTable): DeclarationCode | null {
    if (asset.kind === REPORTED_ASSET_KINDS.etf) {
        return etfCodeOf(asset, table);
    }
    return table[asset.kind];
}
