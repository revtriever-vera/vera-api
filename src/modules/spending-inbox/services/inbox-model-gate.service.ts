import { Injectable } from '@nestjs/common';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import { PERMISSION_REASONS, PermissionReason, READ_TRIGGERS, ReadTrigger } from '../domain/spending-inbox.types';

@Injectable()
export class InboxModelGate {
    public constructor(
        private readonly settings: InboxSettingsDomain,
        private readonly consent: AiConsentService
    ) {}

    public async refusalFor(trigger: ReadTrigger): Promise<PermissionReason | null> {
        if (trigger === READ_TRIGGERS.person) {
            return null;
        }
        if (!(await this.settings.readsAttachmentsWithModel())) {
            return PERMISSION_REASONS.attachmentsPermissionOff;
        }
        return (await this.consent.isGranted()) ? null : PERMISSION_REASONS.aiConsentMissing;
    }
}
