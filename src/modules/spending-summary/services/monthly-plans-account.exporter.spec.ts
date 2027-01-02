import { describe, expect, it, vi } from 'vitest';
import { MonthlyPlanDomain } from '../domain/monthly-plan.domain';
import { MonthlyPlanExportEntry } from '../domain/monthly-plan.types';
import { MonthlyPlansAccountExporter } from './monthly-plans-account.exporter';

describe('MonthlyPlansAccountExporter', () => {
    it('exporta os registros de renda e meta na área própria', async () => {
        const entries: MonthlyPlanExportEntry[] = [
            { kind: 'income', effectiveFrom: '2026-12', amountMinor: 780_000 },
            { kind: 'savings_goal', effectiveFrom: '2026-12', amountMinor: 120_000 }
        ];
        const exporter = new MonthlyPlansAccountExporter({
            exportEntries: vi.fn().mockResolvedValue(entries)
        } as unknown as MonthlyPlanDomain);

        expect(exporter.area).toBe('spending_monthly_plans');
        await expect(exporter.exportAll()).resolves.toEqual(entries);
    });
});
