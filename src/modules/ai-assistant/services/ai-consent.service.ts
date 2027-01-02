import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AiConsent, AiConsentSource } from '../domain/ai-assistant.types';
import { AiConsentRequiredError } from '../domain/ai-assistant.errors';
import { AiConsentDomain } from '../domain/ai-consent.domain';
import { AGGREGATE_NOTICE_VERSION, AI_NOTICE_VERSION } from '../domain/ai-notice';
import { AiAssistantLogService } from './ai-assistant-log.service';
import { AiAssistantMetricsService } from './ai-assistant-metrics.service';

export type AcceptInput =
    { readonly source: Exclude<AiConsentSource, 'whatsapp_link'>; readonly noticeVersion: number } | { readonly source: 'whatsapp_link' };

export type FileConsentCheck = () => Promise<boolean>;

type ConsentScope = 'aggregates' | 'unified';

export function isGrantedBy(consent: AiConsent | null, scope: ConsentScope = 'unified'): boolean {
    if (consent?.revokedAt !== null) {
        return false;
    }
    return consent.noticeVersion === AI_NOTICE_VERSION || (scope === 'aggregates' && consent.noticeVersion === AGGREGATE_NOTICE_VERSION);
}

@Injectable()
export class AiConsentService {
    public constructor(
        private readonly consents: AiConsentDomain,
        private readonly context: AppContext,
        private readonly logs: AiAssistantLogService,
        private readonly metrics: AiAssistantMetricsService
    ) {}

    public async current(): Promise<AiConsent | null> {
        return this.consents.current();
    }

    public async isGranted(scope: ConsentScope = 'unified'): Promise<boolean> {
        return isGrantedBy(await this.consents.current(), scope);
    }

    public fileCheck(requestConsent: boolean | undefined, confirmedUpload: boolean = false): FileConsentCheck {
        return async (): Promise<boolean> => requestConsent !== false && (confirmedUpload || (await this.isGranted()));
    }

    public async assertGranted(scope: ConsentScope = 'unified'): Promise<void> {
        if (!(await this.isGranted(scope))) {
            throw new AiConsentRequiredError();
        }
    }

    public async accept(input: AcceptInput): Promise<void> {
        const noticeVersion: number = input.source === 'whatsapp_link' ? AGGREGATE_NOTICE_VERSION : input.noticeVersion;
        await this.consents.grant({
            noticeVersion,
            source: input.source,
            userId: this.context.get().userId ?? null
        });
        this.logs.granted(noticeVersion, input.source);
        this.metrics.consentGranted(input.source);
    }
}
