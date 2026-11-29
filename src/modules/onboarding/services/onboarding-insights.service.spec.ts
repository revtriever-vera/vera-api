import { describe, expect, it, vi } from 'vitest';
import { ScriptMessage, ScriptTurn } from '../domain/script/script.types';
import { OnboardingEvolutionPreviewService } from './onboarding-evolution-preview.service';
import { OnboardingInsightsService } from './onboarding-insights.service';
import { OnboardingSustainService } from './onboarding-sustain.service';

describe('OnboardingInsightsService', () => {
    it('delegates the sustain speech and the evolution message to their services', async () => {
        const turn: ScriptTurn = { messages: [], effects: [] } as unknown as ScriptTurn;
        const said: ScriptTurn = { messages: [], effects: [], state: {} } as unknown as ScriptTurn;
        const message: ScriptMessage = { text: 'x' } as unknown as ScriptMessage;
        const told = vi.fn((): Promise<ScriptTurn> => Promise.resolve(said));
        const messageOf = vi.fn((): Promise<ScriptMessage | null> => Promise.resolve(message));
        const service: OnboardingInsightsService = new OnboardingInsightsService(
            { told } as unknown as OnboardingSustainService,
            { messageOf } as unknown as OnboardingEvolutionPreviewService
        );

        expect(await service.sustainTold(null, turn)).toBe(said);
        expect(told).toHaveBeenCalledWith(null, turn);
        expect(await service.evolutionMessage()).toBe(message);
    });
});
