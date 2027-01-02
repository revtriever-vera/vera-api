import { describe, expect, it, vi } from 'vitest';
import { LinkCodeApplication } from './link-code.application';

describe('LinkCodeApplication', () => {
    it.each([
        { unified: false, expected: 'consent: true', excluded: '/ai/consent' },
        { unified: true, expected: 'PUT /ai/consent', excluded: 'consent: true' }
    ])('orienta o aceite da tela ativa sem emitir código (tela nova $unified)', async ({ unified, expected, excluded }) => {
        const issuer = { allow: vi.fn(), issue: vi.fn() };
        const consent = { allowWhatsAppLink: vi.fn().mockResolvedValue(false), policy: vi.fn().mockResolvedValue({ unified }) };
        const application = new LinkCodeApplication(
            { liveOfUser: vi.fn().mockResolvedValue(null) } as never,
            issuer as never,
            {} as never,
            { require: vi.fn().mockResolvedValue({}) } as never,
            consent as never,
            { get: () => ({ userId: 'user' }) } as never,
            {} as never,
            {} as never
        );

        const result = application.issue({ consent: unified });
        await expect(result).rejects.toMatchObject({
            code: 'whatsapp.consent_required',
            status: 422,
            detail: expect.stringContaining(expected)
        });
        await expect(result).rejects.toMatchObject({ detail: expect.not.stringContaining(excluded) });
        expect(issuer.issue).not.toHaveBeenCalled();
    });
});
