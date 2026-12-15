import { Injectable } from '@nestjs/common';
import { AcceptInput, AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { AccountModules, AccountModulesService } from '../../identity/services/account-modules.service';
import { PlanGateService } from '../../plans/services/plan-gate.service';
import { ScriptModules } from '../domain/script/script.types';

const ONBOARDING_SOURCE: AcceptInput['source'] = 'onboarding';

@Injectable()
export class OnboardingAccountService {
    public constructor(
        private readonly modules: AccountModulesService,
        private readonly gate: PlanGateService,
        private readonly consent: AiConsentService
    ) {}

    public async currentModules(): Promise<AccountModules> {
        return this.modules.current();
    }

    public async changeModules(modules: ScriptModules): Promise<void> {
        await this.modules.change(modules);
    }

    public async shouldAskAiConsent(): Promise<boolean> {
        if (!(await this.gate.allows('ai'))) {
            return false;
        }
        return !(await this.consent.isGranted());
    }

    public async allowAi(): Promise<void> {
        if (await this.shouldAskAiConsent()) {
            await this.consent.accept({ source: ONBOARDING_SOURCE });
        }
    }
}
