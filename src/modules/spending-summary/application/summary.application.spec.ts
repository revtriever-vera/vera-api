import { describe, expect, it, vi } from 'vitest';
import { SpendingSummaryService } from '../services/spending-summary.service';
import { SummaryApplication } from './summary.application';

describe('SummaryApplication', () => {
    it('sem mês pede o padrão ao service', async () => {
        const build = vi.fn().mockResolvedValue({ month: '2026-09' });

        await new SummaryApplication({ build } as unknown as SpendingSummaryService).get(undefined);

        expect(build).toHaveBeenCalledWith(null, false);
    });

    it('repassa o mês pedido', async () => {
        const build = vi.fn().mockResolvedValue({ month: '2026-08' });

        await new SummaryApplication({ build } as unknown as SpendingSummaryService).get('2026-08', true);

        expect(build).toHaveBeenCalledWith('2026-08', true);
    });

    it('repassa mudança de renda ou meta para o service', async () => {
        const changePlan = vi.fn().mockResolvedValue({ outcome: 'changed' });
        const input = { month: '2026-08', kind: 'income' as const, amountMinor: 780_000, inherit: false, expectedRevision: null };

        await new SummaryApplication({ changePlan } as unknown as SpendingSummaryService).changePlan(input);

        expect(changePlan).toHaveBeenCalledWith(input);
    });
});
