import { describe, expect, it, vi } from 'vitest';
import { PortfolioSettingsDomain } from '../domain/portfolio-settings.domain';
import { PortfolioSettingsReaderService } from './portfolio-settings-reader.service';

describe('PortfolioSettingsReaderService', () => {
    it('devolve moeda base, tolerância e se a meta foi definida, sem campos internos', async () => {
        const ensure = vi
            .fn()
            .mockResolvedValue({ id: 's1', companyId: 'c1', baseCurrency: 'USD', toleranceBps: 250, targetsDefinedAt: null });

        const view = await new PortfolioSettingsReaderService({ ensure } as unknown as PortfolioSettingsDomain).get();

        expect(view).toEqual({ baseCurrency: 'USD', toleranceBps: 250, targetsDefined: false });
    });

    it('meta salva pela pessoa vira definida', async () => {
        const ensure = vi
            .fn()
            .mockResolvedValue({ baseCurrency: 'BRL', toleranceBps: 500, targetsDefinedAt: new Date('2026-12-14T12:00:00Z') });

        const view = await new PortfolioSettingsReaderService({ ensure } as unknown as PortfolioSettingsDomain).get();

        expect(view.targetsDefined).toBe(true);
    });
});
