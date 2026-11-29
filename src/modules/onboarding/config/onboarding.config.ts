import { registerAs } from '@nestjs/config';
import { z } from 'zod';

const flag = z
    .enum(['true', 'false'])
    .optional()
    .transform((value: string | undefined): boolean => value === 'true');

const schema = z.object({
    ONBOARDING_EVOLUTION_CARD_ENABLED: flag
});

export type OnboardingSettings = z.infer<typeof schema>;

export function parseOnboardingConfig(env: NodeJS.ProcessEnv): OnboardingSettings {
    return schema.parse(env);
}

export const onboardingConfig = registerAs('onboarding', (): OnboardingSettings => parseOnboardingConfig(process.env));
