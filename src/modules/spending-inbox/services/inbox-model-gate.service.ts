import { Injectable } from '@nestjs/common';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import { PERMISSION_REASONS, PermissionReason } from '../domain/spending-inbox.types';

@Injectable()
export class InboxModelGate {
    public constructor(private readonly consent: AiConsentService) {}

    public async refusal(): Promise<PermissionReason | null> {
        return (await this.consent.isGranted()) ? null : PERMISSION_REASONS.aiConsentMissing;
    }
}
