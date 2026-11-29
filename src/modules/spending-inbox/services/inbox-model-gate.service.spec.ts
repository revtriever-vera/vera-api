import { describe, expect, it, vi } from 'vitest';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import { InboxModelGate } from './inbox-model-gate.service';

function build(permission: boolean, consent: boolean) {
    const settings = { readsAttachmentsWithModel: vi.fn().mockResolvedValue(permission) };
    const consents = { isGranted: vi.fn().mockResolvedValue(consent) };
    const gate = new InboxModelGate(settings as unknown as InboxSettingsDomain, consents as unknown as AiConsentService);
    return { gate, settings, consents };
}

describe('InboxModelGate', () => {
    it('o toque da pessoa vale como permissão daquele item, sem olhar a conta', async () => {
        const { gate, settings, consents } = build(false, false);

        await expect(gate.refusalFor('person')).resolves.toBeNull();
        expect(settings.readsAttachmentsWithModel).not.toHaveBeenCalled();
        expect(consents.isGranted).not.toHaveBeenCalled();
    });

    it('na chegada, pede a permissão da conta e depois a permissão de envio ao modelo', async () => {
        await expect(build(false, true).gate.refusalFor('arrival')).resolves.toBe('attachments_permission_off');
        await expect(build(true, false).gate.refusalFor('arrival')).resolves.toBe('ai_consent_missing');
        await expect(build(true, true).gate.refusalFor('arrival')).resolves.toBeNull();
    });
});
