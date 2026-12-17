import { Injectable } from '@nestjs/common';
import { AcceptInput, AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { AccountModules, AccountModulesService } from '../../identity/services/account-modules.service';
import { CurrentUserService } from '../../identity/services/current-user.service';
import { PlanGateService } from '../../plans/services/plan-gate.service';
import { ScriptModules } from '../domain/script/script.types';

export interface AiFacts {
    readonly aiAvailable: boolean;
    readonly askAiConsent: boolean;
}

const ONBOARDING_SOURCE: AcceptInput['source'] = 'onboarding';

@Injectable()
export class OnboardingAccountService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly gate: PlanGateService,
        private readonly consent: AiConsentService,
        private readonly user: CurrentUserService
    ) {}

    public async currentUser(): Promise<{ readonly id: string; readonly name: string }> {
        return this.user.require();
    }

    public async assertAiAllowed(): Promise<void> {
        await this.gate.assert('ai');
        await this.consent.assertGranted();
    }

    public async currentModules(): Promise<AccountModules> {
        return this.modules.current();
    }

    public async changeModules(modules: ScriptModules): Promise<void> {
        await this.modules.change(modules);
    }

    public async aiFacts(): Promise<AiFacts> {
        if (!(await this.gate.allows('ai'))) {
            return { aiAvailable: false, askAiConsent: false };
        }
        return { aiAvailable: true, askAiConsent: !(await this.consent.isGranted()) };
    }

    public async allowAi(): Promise<void> {
        if ((await this.aiFacts()).askAiConsent) {
            await this.consent.accept({ source: ONBOARDING_SOURCE });
        }
    }
}
