import { Injectable } from '@nestjs/common';
import type { AppLocale } from '../../../shared/i18n/locale';
import { OnboardingSustainPort, SustainSpeech } from '../../onboarding/services/onboarding-sustain.port';
import { INCOME_STATES } from '../domain/sustain-income.types';
import { Sustain, SUSTAIN_STATES } from '../domain/sustain.types';
import { SustainLogService } from './sustain-log.service';
import { SustainReaderService } from './sustain-reader.service';
import { SustainSentences, SustainTextService } from './sustain-text.service';

function present(parts: readonly (string | null)[]): string[] {
    return parts.filter((part: string | null): part is string => part !== null && part !== '');
}

function hasHalf(sustain: Sustain): boolean {
    if (sustain.state === SUSTAIN_STATES.needsSpendingModule) {
        return (sustain.sustainable?.monthlyMinor ?? 0) > 0;
    }
    return sustain.state === SUSTAIN_STATES.needsPortfolioModule && sustain.target !== null;
}

export function onboardingSpeechOf(sustain: Sustain, sentences: SustainSentences): SustainSpeech | null {
    const income: string | null = sustain.income?.state === INCOME_STATES.ready ? sentences.income : null;
    if (sustain.state === SUSTAIN_STATES.ready) {
        return {
            told: 'full',
            paragraphs: present([sentences.coverage.join(' '), sentences.math, income]),
            summary: sentences.coverage[0] ?? null
        };
    }
    if (!hasHalf(sustain)) {
        return null;
    }
    return { told: 'partial', paragraphs: present([sentences.pending.join(' '), income]), summary: null };
}

@Injectable()
export class SustainOnboardingSpeech extends OnboardingSustainPort {
    public constructor(
        private readonly reader: SustainReaderService,
        private readonly texts: SustainTextService,
        private readonly logs: SustainLogService
    ) {
        super();
    }

    public async speech(locale: AppLocale): Promise<SustainSpeech | null> {
        const sustain: Sustain = await this.reader.read();
        this.logs.computed(sustain);
        return onboardingSpeechOf(sustain, this.texts.sentences(sustain, null, locale));
    }
}
