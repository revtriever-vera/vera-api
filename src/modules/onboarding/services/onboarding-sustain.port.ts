import type { AppLocale } from '../../../shared/i18n/locale';
import type { SustainSpeech } from '../domain/script/script-sustain';

export type { SustainSpeech };

export abstract class OnboardingSustainPort {
    public abstract speech(locale: AppLocale): Promise<SustainSpeech | null>;
}
