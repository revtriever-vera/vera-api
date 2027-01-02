import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { XlsxCell } from '../../../shared/spreadsheet/xlsx';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem } from '../domain/group-targets.types';
import { GroupTargetsAccountSpreadsheet } from './group-targets-account.spreadsheet';

const ITEMS: GroupTargetItem[] = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
];

describe('GroupTargetsAccountSpreadsheet', () => {
    it('omite a aba quando não existe divisão salva', async () => {
        const exporter = new GroupTargetsAccountSpreadsheet(
            { findCurrent: vi.fn().mockResolvedValue(null) } as unknown as GroupTargetsDomain,
            { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext
        );

        await expect(exporter.sheets()).resolves.toEqual([]);
    });

    it('gera a aba Divisão por grupo em metas.xlsx no idioma da sessão', async () => {
        const current = { targets: ITEMS, updatedAt: '2027-01-02T10:00:00.000Z' };
        const ptExporter = new GroupTargetsAccountSpreadsheet(
            { findCurrent: vi.fn().mockResolvedValue(current) } as unknown as GroupTargetsDomain,
            { get: () => ({ locale: 'pt-BR' }) } as unknown as AppContext
        );
        const enExporter = new GroupTargetsAccountSpreadsheet(
            { findCurrent: vi.fn().mockResolvedValue(current) } as unknown as GroupTargetsDomain,
            { get: () => ({ locale: 'en' }) } as unknown as AppContext
        );

        const ptSheets = await ptExporter.sheets();
        const enSheets = await enExporter.sheets();
        const ptRows: (readonly XlsxCell[])[] = [];
        for await (const row of ptSheets[0]!.rows) {
            ptRows.push(row);
        }

        expect(ptSheets).toHaveLength(1);
        expect(ptSheets[0]?.file).toBe('metas');
        expect(ptSheets[0]?.name).toBe('Divisão por grupo');
        expect(ptRows).toEqual([
            ['Renda fixa', { value: 0.6, numFmt: '0.00%' }],
            ['Ações', { value: 0.25, numFmt: '0.00%' }],
            ['Fundos imobiliários', { value: 0.15, numFmt: '0.00%' }],
            ['Exterior', { value: 0, numFmt: '0.00%' }],
            ['Cripto', { value: 0, numFmt: '0.00%' }]
        ]);
        expect(enSheets[0]?.name).toBe('Group split');
    });
});
