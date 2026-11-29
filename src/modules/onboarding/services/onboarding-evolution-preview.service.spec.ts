import { describe, expect, it, vi } from 'vitest';
import { PortfolioEvolutionReaderService } from '../../portfolio-watch/services/portfolio-evolution-reader.service';
import { OnboardingSettings } from '../config/onboarding.config';
import { OnboardingEvolutionPreviewService } from './onboarding-evolution-preview.service';
import { OnboardingLogService } from './onboarding-log.service';

function serviceOf(preview: () => Promise<unknown>, enabled: boolean) {
    const log = { evolutionPreview: vi.fn(), evolutionPreviewFailed: vi.fn() };
    const settings: OnboardingSettings = { ONBOARDING_EVOLUTION_CARD_ENABLED: enabled };
    const service: OnboardingEvolutionPreviewService = new OnboardingEvolutionPreviewService(
        { preview: vi.fn(preview) } as unknown as PortfolioEvolutionReaderService,
        settings,
        log as unknown as OnboardingLogService
    );
    return { service, log };
}

const PREVIEW = {
    status: 'building',
    baseCurrency: 'BRL',
    firstContribution: { month: '2019-11', totalMinor: 8_240_000 },
    operationCount: 214
};

describe('OnboardingEvolutionPreviewService', () => {
    it('monta a fala com os números da série e o cartão quando a configuração está ligada', async () => {
        const { service, log } = serviceOf(() => Promise.resolve(PREVIEW), true);

        const message = await service.messageOf();

        expect(message?.payload.card).toMatchObject({ type: 'evolutionPreview', firstMonth: '2019-11', operationCount: 214 });
        expect(log.evolutionPreview).toHaveBeenCalledWith({ status: 'building', operations: 214, sent: true, card: true });
    });

    it('desligada, a fala sai sem cartão', async () => {
        const { service } = serviceOf(() => Promise.resolve(PREVIEW), false);

        expect((await service.messageOf())?.payload).toEqual({});
    });

    it('uma falha na leitura não derruba o roteiro: sem fala e com aviso no log', async () => {
        const { service, log } = serviceOf(() => Promise.reject(new Error('boom')), true);

        expect(await service.messageOf()).toBeNull();
        expect(log.evolutionPreviewFailed).toHaveBeenCalled();
    });
});
