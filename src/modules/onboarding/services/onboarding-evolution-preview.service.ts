import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { EvolutionPreview, PortfolioEvolutionReaderService } from '../../portfolio-watch/services/portfolio-evolution-reader.service';
import { onboardingConfig } from '../config/onboarding.config';
import { evolutionPreviewMessage, EvolutionPreviewFacts } from '../domain/script/portfolio/evolution-preview';
import { ScriptMessage } from '../domain/script/script.types';
import { OnboardingLogService } from './onboarding-log.service';

function factsOf(preview: EvolutionPreview): EvolutionPreviewFacts {
    return {
        status: preview.status,
        currency: preview.baseCurrency,
        firstMonth: preview.firstContribution?.month ?? null,
        contributionMinor: preview.firstContribution?.totalMinor ?? 0,
        operationCount: preview.operationCount
    };
}

@Injectable()
export class OnboardingEvolutionPreviewService {
    public constructor(
        private readonly evolution: PortfolioEvolutionReaderService,
        @Inject(onboardingConfig.KEY) private readonly config: ConfigType<typeof onboardingConfig>,
        private readonly log: OnboardingLogService
    ) {}

    public async messageOf(): Promise<ScriptMessage | null> {
        const facts: EvolutionPreviewFacts | null = await this.factsOrNull();
        if (facts === null) {
            return null;
        }
        const card: boolean = this.config.ONBOARDING_EVOLUTION_CARD_ENABLED;
        const message: ScriptMessage | null = evolutionPreviewMessage(facts, card);
        this.log.evolutionPreview({ status: facts.status, operations: facts.operationCount, sent: message !== null, card });
        return message;
    }

    private async factsOrNull(): Promise<EvolutionPreviewFacts | null> {
        try {
            return factsOf(await this.evolution.preview());
        } catch (error: unknown) {
            this.log.evolutionPreviewFailed(error);
            return null;
        }
    }
}
