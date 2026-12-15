import { describe, expect, it, vi } from 'vitest';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { CurrentUserService } from '../../identity/services/current-user.service';
import { PlanGateService } from '../../plans/services/plan-gate.service';
import { OnboardingAccountService } from './onboarding-account.service';

interface Built {
    readonly service: OnboardingAccountService;
    readonly accept: ReturnType<typeof vi.fn>;
    readonly change: ReturnType<typeof vi.fn>;
}

function build(allows: boolean, granted: boolean): Built {
    const accept: ReturnType<typeof vi.fn> = vi.fn();
    const change: ReturnType<typeof vi.fn> = vi.fn();
    const service: OnboardingAccountService = new OnboardingAccountService(
        { current: vi.fn().mockResolvedValue({ portfolio: true, spending: false }), change } as unknown as AccountModulesService,
        { allows: vi.fn().mockResolvedValue(allows) } as unknown as PlanGateService,
        { isGranted: vi.fn().mockResolvedValue(granted), accept } as unknown as AiConsentService,
        { require: vi.fn() } as unknown as CurrentUserService
    );
    return { service, accept, change };
}

describe('OnboardingAccountService', () => {
    it('lê e grava os módulos da conta', async () => {
        const { service, change } = build(true, false);

        expect(await service.currentModules()).toEqual({ portfolio: true, spending: false });
        await service.changeModules({ portfolio: true, spending: true });

        expect(change).toHaveBeenCalledWith({ portfolio: true, spending: true });
    });

    it('pergunta a IA só quando ela está disponível e a conta ainda não deu a permissão', async () => {
        expect(await build(true, false).service.aiFacts()).toEqual({ aiAvailable: true, askAiConsent: true });
        expect(await build(true, true).service.aiFacts()).toEqual({ aiAvailable: true, askAiConsent: false });
        expect(await build(false, false).service.aiFacts()).toEqual({ aiAvailable: false, askAiConsent: false });
    });

    it('grava a permissão de IA com a origem onboarding', async () => {
        const { service, accept } = build(true, false);

        await service.allowAi();

        expect(accept).toHaveBeenCalledWith({ source: 'onboarding' });
    });

    it('não grava de novo quando a permissão já existe ou a IA não está disponível', async () => {
        const granted: Built = build(true, true);
        const locked: Built = build(false, false);

        await granted.service.allowAi();
        await locked.service.allowAi();

        expect(granted.accept).not.toHaveBeenCalled();
        expect(locked.accept).not.toHaveBeenCalled();
    });
});
