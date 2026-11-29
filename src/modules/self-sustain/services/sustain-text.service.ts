import { Injectable } from '@nestjs/common';
import { AppLocale } from '../../../shared/i18n/locale';
import { SustainSentences, sustainAnswerText, sustainSentencesOf } from '../domain/sustain-text';
import { SustainProjection } from '../domain/sustain-projection.types';
import { Sustain } from '../domain/sustain.types';

export type { SustainSentences };

@Injectable()
export class SustainTextService {
    public sentences(sustain: Sustain, projection: SustainProjection | null, locale: AppLocale): SustainSentences {
        return sustainSentencesOf(sustain, projection, locale);
    }

    public answer(sustain: Sustain, projection: SustainProjection | null, locale: AppLocale): string {
        return sustainAnswerText(sustainSentencesOf(sustain, projection, locale));
    }
}
