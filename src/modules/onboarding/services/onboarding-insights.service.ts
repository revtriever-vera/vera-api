import { Injectable } from '@nestjs/common';
import { SustainCue } from '../domain/script/script-sustain';
import { ScriptMessage, ScriptTurn } from '../domain/script/script.types';
import { OnboardingEvolutionPreviewService } from './onboarding-evolution-preview.service';
import { OnboardingSustainService } from './onboarding-sustain.service';

@Injectable()
export class OnboardingInsightsService {
    public constructor(
        private readonly sustain: OnboardingSustainService,
        private readonly evolution: OnboardingEvolutionPreviewService
    ) {}

    public async sustainTold(cue: SustainCue | null, turn: ScriptTurn): Promise<ScriptTurn> {
        return this.sustain.told(cue, turn);
    }

    public async evolutionMessage(): Promise<ScriptMessage | null> {
        return this.evolution.messageOf();
    }
}
