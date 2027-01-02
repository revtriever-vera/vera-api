import { describe, expect, it } from 'vitest';
import { REQUIRED_ROLE_KEY } from '../../../identity/services/requires-role.decorator';
import { ALLOW_PAUSED_KEY, REQUIRED_FEATURE_KEY } from '../../../plans/services/requires-feature.decorator';
import { AiConsentController } from './ai-consent.controller';

describe('AiConsentController', () => {
    it('permite aceitar com a cota pausada e mantém as exigências de plano e papel', () => {
        const accept = Object.getOwnPropertyDescriptor(AiConsentController.prototype, 'accept')?.value as object;
        expect(Reflect.getMetadata(ALLOW_PAUSED_KEY, accept)).toBe(true);
        expect(Reflect.getMetadata(REQUIRED_FEATURE_KEY, accept)).toBe('ai');
        expect(Reflect.getMetadata(REQUIRED_ROLE_KEY, accept)).toBe('editor');
    });
});
