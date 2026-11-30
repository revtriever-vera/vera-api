import { describe, expect, it, vi } from 'vitest';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { InboxModelGate } from './inbox-model-gate.service';

function build(consent: boolean): InboxModelGate {
    const consents = { isGranted: vi.fn().mockResolvedValue(consent) };
    return new InboxModelGate(consents as unknown as AiConsentService);
}

describe('InboxModelGate', () => {
    it('lê o PDF e a imagem sem pedir permissão da conta, só a permissão de envio ao modelo', async () => {
        await expect(build(false).refusal()).resolves.toBe('ai_consent_missing');
        await expect(build(true).refusal()).resolves.toBeNull();
    });
});
