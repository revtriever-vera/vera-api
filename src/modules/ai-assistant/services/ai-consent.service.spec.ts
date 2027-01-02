import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { AiConsent } from '../domain/ai-assistant.types';
import { AiConsentDomain } from '../domain/ai-consent.domain';
import { AI_NOTICE_VERSION, UNIFIED_NOTICE_VERSION } from '../domain/ai-notice';
import { AiAssistantLogService } from './ai-assistant-log.service';
import { AiAssistantMetricsService } from './ai-assistant-metrics.service';
import { AiConsentRequiredError, AiConsentService, isGrantedBy } from './ai-consent.service';

function consent(overrides: Partial<AiConsent>): AiConsent {
    return { noticeVersion: AI_NOTICE_VERSION, revokedAt: null, ...overrides } as AiConsent;
}

function build(current: AiConsent | null, unified: boolean = false, userId: string | null = 'user-1') {
    const newVeraEnabled = vi.fn().mockResolvedValue(unified);
    const grant = vi.fn().mockResolvedValue(consent({}));
    const granted = vi.fn();
    const consentGranted = vi.fn();
    const service: AiConsentService = new AiConsentService(
        { current: vi.fn().mockResolvedValue(current), grant } as unknown as AiConsentDomain,
        { get: () => ({ userId: userId ?? undefined }) } as unknown as AppContext,
        { granted } as unknown as AiAssistantLogService,
        { consentGranted } as unknown as AiAssistantMetricsService,
        { newVeraEnabled } as never
    );
    return { service, grant, granted, consentGranted, newVeraEnabled };
}

describe('AiConsentService', () => {
    it('a versão 2 cobre a 1, a 1 não cobre a 2 e versões desconhecidas não concedem acesso', () => {
        expect(isGrantedBy(null, 1)).toBe(false);
        expect(isGrantedBy(consent({}), 1)).toBe(true);
        expect(isGrantedBy(consent({}), 2)).toBe(false);
        expect(isGrantedBy(consent({ noticeVersion: 2 }), 1)).toBe(true);
        expect(isGrantedBy(consent({ noticeVersion: 3 }), 1)).toBe(false);
        expect(isGrantedBy(consent({ noticeVersion: 3 }), 2)).toBe(false);
        expect(isGrantedBy(consent({ revokedAt: new Date() }), 1)).toBe(false);
    });

    it.each([
        { revokedAt: null, granted: true },
        { revokedAt: new Date(), granted: false }
    ])('a ida e volta entre telas preserva o estado da versão 2 (concedida = $granted)', async ({ revokedAt, granted }) => {
        const { service, newVeraEnabled, grant } = build(consent({ noticeVersion: UNIFIED_NOTICE_VERSION, revokedAt }), true);
        expect(await service.isGranted()).toBe(granted);

        newVeraEnabled.mockResolvedValue(false);
        expect(await service.isGranted()).toBe(granted);
        expect(await service.allowWhatsAppLink(false)).toBe(granted);
        expect(await service.fileCheck(undefined)()).toBe(false);

        newVeraEnabled.mockResolvedValue(true);
        expect(await service.isGranted()).toBe(granted);
        expect(grant).not.toHaveBeenCalled();
    });

    it('na tela atual a ajuda é livre e a confirmação vale só para aquele arquivo, mesmo sem aceite da conta', async () => {
        const { service, grant } = build(null);
        await expect(service.assertGranted('help')).resolves.toBeUndefined();
        expect(await service.fileCheck(true)()).toBe(true);
        expect(await service.fileCheck(undefined)()).toBe(false);
        expect(await service.fileCheck(false)()).toBe(false);
        expect(await build(consent({})).service.fileCheck(undefined)()).toBe(false);
        expect(grant).not.toHaveBeenCalled();
    });

    it('cada envio do mesmo arquivo confere novamente qual permissão vale', async () => {
        const { service, newVeraEnabled } = build(consent({}));
        const check = service.fileCheck(true);
        expect(await check()).toBe(true);
        newVeraEnabled.mockResolvedValue(true);
        expect(await check()).toBe(false);
    });

    it('na nova tela a versão antiga não autoriza a ajuda, o arquivo, o WhatsApp nem os resumos', async () => {
        const { service, grant } = build(consent({}), true);
        expect(await service.isGranted()).toBe(false);
        expect(await service.fileCheck(true)()).toBe(false);
        expect(await service.allowWhatsAppLink(true)).toBe(false);
        expect(grant).not.toHaveBeenCalled();
        await expect(service.assertGranted('help')).rejects.toMatchObject({ code: 'ai.consent_required' });
    });

    it('a permissão única dispensa o aceite por arquivo e respeita a recusa e a revogação', async () => {
        const current = consent({ noticeVersion: UNIFIED_NOTICE_VERSION });
        const { service } = build(current, true);
        expect(await service.fileCheck(undefined)()).toBe(true);
        expect(await service.fileCheck(true)()).toBe(true);
        expect(await service.fileCheck(false)()).toBe(false);
        expect(await service.allowWhatsAppLink(false)).toBe(true);
        await expect(service.assertGranted('help')).resolves.toBeUndefined();
        expect(await build(null, true).service.fileCheck(true)()).toBe(false);
        expect(await build({ ...current, revokedAt: new Date() }, true).service.fileCheck(true)()).toBe(false);
    });

    it.each([
        { unified: false, currentVersion: 1, noticeVersion: 0 },
        { unified: false, currentVersion: 1, noticeVersion: 2 },
        { unified: true, currentVersion: 2, noticeVersion: 1 },
        { unified: true, currentVersion: 2, noticeVersion: 3 }
    ])('recusa aviso $noticeVersion quando a versão é $currentVersion', async ({ unified, currentVersion, noticeVersion }) => {
        const { service, grant } = build(null, unified);
        await expect(service.accept({ source: 'summary_card', noticeVersion })).rejects.toMatchObject({
            code: 'ai.notice_outdated',
            status: 409,
            meta: { currentVersion }
        });
        expect(grant).not.toHaveBeenCalled();
    });

    it('assertGranted passa com permissão e lança ai.consent_required sem ela', async () => {
        await expect(build(consent({})).service.assertGranted()).resolves.toBeUndefined();
        const denied = build(null).service.assertGranted();
        await expect(denied).rejects.toBeInstanceOf(AiConsentRequiredError);
        await expect(denied).rejects.toMatchObject({ code: 'ai.consent_required', status: 403 });
        expect(await build(consent({})).service.isGranted()).toBe(true);
    });

    it('o vínculo na tela atual só concede a versão 1 com aceite e preserva uma permissão já concedida', async () => {
        const { service, grant } = build(null);
        expect(await service.allowWhatsAppLink(false)).toBe(false);
        expect(grant).not.toHaveBeenCalled();
        const existing = build(consent({}));
        expect(await existing.service.allowWhatsAppLink(true)).toBe(true);
        expect(existing.grant).not.toHaveBeenCalled();
    });

    it('aceitar no vínculo da tela atual grava a versão 1, a origem e a pessoa da sessão, e registra log e métrica', async () => {
        const { service, grant, granted, consentGranted } = build(null);

        expect(await service.allowWhatsAppLink(true)).toBe(true);

        expect(grant).toHaveBeenCalledWith({ noticeVersion: AI_NOTICE_VERSION, source: 'whatsapp_link', userId: 'user-1' });
        expect(granted).toHaveBeenCalledWith(AI_NOTICE_VERSION, 'whatsapp_link');
        expect(consentGranted).toHaveBeenCalledWith('whatsapp_link');
    });

    it('aceitar fora de uma sessão com pessoa grava sem pessoa', async () => {
        const { service, grant } = build(null, false, null);

        await service.accept({ source: 'summary_card', noticeVersion: AI_NOTICE_VERSION });

        expect(grant).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
    });
});
