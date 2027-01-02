import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { AiConsent, AiConsentSource } from '../domain/ai-assistant.types';
import { AiConsentRequiredError, AiNoticeOutdatedError } from '../domain/ai-assistant.errors';
import { AiConsentDomain } from '../domain/ai-consent.domain';
import { AI_NOTICE_VERSION, UNIFIED_NOTICE_VERSION } from '../domain/ai-notice';
import { AiAssistantLogService } from './ai-assistant-log.service';
import { AiAssistantMetricsService } from './ai-assistant-metrics.service';

export { AiConsentRequiredError };

export type FileConsentCheck = () => Promise<boolean>;
type ConsentUse = 'account' | 'help' | { readonly fileConsent: boolean | undefined } | { readonly linkConsent: boolean };

export interface ConsentPolicy {
    readonly noticeVersion: number;
    readonly unified: boolean;
}

const ORIGINAL: ConsentPolicy = { noticeVersion: AI_NOTICE_VERSION, unified: false };
const UNIFIED: ConsentPolicy = { noticeVersion: UNIFIED_NOTICE_VERSION, unified: true };

export function isGrantedBy(consent: AiConsent | null, requiredVersion: number): boolean {
    if (consent?.revokedAt !== null) {
        return false;
    }
    return (
        consent.noticeVersion === requiredVersion ||
        (requiredVersion === AI_NOTICE_VERSION && consent.noticeVersion === UNIFIED_NOTICE_VERSION)
    );
}

@Injectable()
export class AiConsentService {
    public constructor(
        private readonly consents: AiConsentDomain,
        private readonly context: AppContext,
        private readonly logs: AiAssistantLogService,
        private readonly metrics: AiAssistantMetricsService,
        private readonly modules: AccountModulesService
    ) {}

    public async policy(): Promise<ConsentPolicy> {
        return (await this.modules.newVeraEnabled()) ? UNIFIED : ORIGINAL;
    }

    public async isGranted(): Promise<boolean> {
        return this.authorize('account');
    }

    public fileCheck(fileConsent: boolean | undefined): FileConsentCheck {
        return async (): Promise<boolean> => fileConsent !== false && (await this.authorize({ fileConsent }));
    }

    public async assertGranted(use: 'account' | 'help' = 'account'): Promise<void> {
        if (!(await this.authorize(use))) {
            throw new AiConsentRequiredError();
        }
    }

    public async allowWhatsAppLink(accepted: boolean): Promise<boolean> {
        return this.authorize({ linkConsent: accepted });
    }

    public async accept(input: {
        readonly source: Exclude<AiConsentSource, 'whatsapp_link'>;
        readonly noticeVersion: number;
    }): Promise<void> {
        const policy: ConsentPolicy = await this.policy();
        if (input.noticeVersion !== policy.noticeVersion) {
            throw new AiNoticeOutdatedError(policy.noticeVersion);
        }
        await this.grant(input.source, policy.noticeVersion);
    }

    private async authorize(use: ConsentUse): Promise<boolean> {
        const policy: ConsentPolicy = await this.policy();
        if (policy.unified || use === 'account') {
            return isGrantedBy(await this.consents.current(), policy.noticeVersion);
        }
        if (use === 'help') {
            return true;
        }
        if ('fileConsent' in use) {
            return use.fileConsent === true;
        }
        if (isGrantedBy(await this.consents.current(), policy.noticeVersion)) {
            return true;
        }
        if (!use.linkConsent) {
            return false;
        }
        await this.grant('whatsapp_link', policy.noticeVersion);
        return true;
    }

    private async grant(source: AiConsentSource, noticeVersion: number): Promise<void> {
        await this.consents.grant({ noticeVersion, source, userId: this.context.get().userId ?? null });
        this.logs.granted(noticeVersion, source);
        this.metrics.consentGranted(source);
    }
}
