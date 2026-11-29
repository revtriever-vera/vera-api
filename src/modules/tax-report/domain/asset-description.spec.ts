import { describe, expect, it } from 'vitest';
import { descriptionOf, formatCnpj } from './asset-description';
import { DatedHolding, ReportedAsset } from './tax-report.types';

const PETR4: ReportedAsset = {
    id: 'asset',
    symbol: 'PETR4',
    name: 'Petrobras',
    kind: 'stock',
    currency: 'BRL',
    issuerCnpj: '33000167000101',
    etfClass: null
};

function at(quantity: string, costMinor: number | null): DatedHolding {
    return { date: '2025-12-31', quantity, costMinor };
}

describe('descriptionOf', () => {
    it('writes the card example', () => {
        expect(descriptionOf(PETR4, null, at('150', 525000), 2025)).toBe(
            '150 ações de Petrobras (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 35,00 por unidade.'
        );
    });

    it('says cotas for FII and ETF, BDRs for BDR, and the singular for one unit', () => {
        expect([
            descriptionOf({ ...PETR4, kind: 'fii', issuerCnpj: null }, null, at('2', 2000), 2025),
            descriptionOf({ ...PETR4, kind: 'etf', issuerCnpj: null }, null, at('1', 1000), 2025),
            descriptionOf({ ...PETR4, kind: 'bdr', issuerCnpj: null }, null, at('3', 3000), 2025),
            descriptionOf({ ...PETR4, kind: 'bdr', issuerCnpj: null }, null, at('1', 1000), 2025),
            descriptionOf(PETR4, null, at('1', 1000), 2025)
        ]).toEqual([
            '2 cotas de Petrobras (PETR4), custo médio de R$ 10,00 por unidade.',
            '1 cota de Petrobras (PETR4), custo médio de R$ 10,00 por unidade.',
            '3 BDRs de Petrobras (PETR4), custo médio de R$ 10,00 por unidade.',
            '1 BDR de Petrobras (PETR4), custo médio de R$ 10,00 por unidade.',
            '1 ação de Petrobras (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 10,00 por unidade.'
        ]);
    });

    it('groups thousands, keeps a fraction, and rounds the unit cost half up to the cent', () => {
        expect(descriptionOf({ ...PETR4, issuerCnpj: null }, null, at('1500.5', 300000001), 2025)).toBe(
            '1.500,5 ações de Petrobras (PETR4), custo médio de R$ 1.999,33 por unidade.'
        );
        expect(descriptionOf({ ...PETR4, issuerCnpj: null }, null, at('3', 100), 2025)).toBe(
            '3 ações de Petrobras (PETR4), custo médio de R$ 0,33 por unidade.'
        );
    });

    it('leaves the cost out when it is unknown, and the name out when it is only the symbol', () => {
        expect(descriptionOf({ ...PETR4, name: 'PETR4' }, null, at('10', null), 2025)).toBe('10 ações de PETR4, CNPJ 33.000.167/0001-01.');
    });

    it('says the position was closed in the year only when it was held at the start, and has nothing to say without the 31/12 holding', () => {
        expect(descriptionOf(PETR4, at('10', 20000), at('0', 0), 2025)).toBe('Posição encerrada em 2025.');
        expect(descriptionOf(PETR4, at('0', 0), at('0', 0), 2025)).toBeNull();
        expect(descriptionOf(PETR4, null, at('0', 0), 2025)).toBeNull();
        expect(descriptionOf(PETR4, null, null, 2025)).toBeNull();
    });

    it('formats the CNPJ with punctuation', () => {
        expect(formatCnpj('33000167000101')).toBe('33.000.167/0001-01');
    });
});
