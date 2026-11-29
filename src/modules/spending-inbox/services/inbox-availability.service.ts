import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { InboxReceivingUnavailableError } from '../domain/spending-inbox.errors';

export interface ReceivingSettings {
    readonly domain: string;
    readonly secret: string;
}

@Injectable()
export class InboxAvailability {
    public constructor(@Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>) {}

    public require(): ReceivingSettings {
        const domain: string | null = this.config.INBOX_EMAIL_DOMAIN;
        const secret: string | null = this.config.INBOX_SIGNING_SECRET;
        if (domain === null || secret === null) {
            throw new InboxReceivingUnavailableError();
        }
        return { domain, secret };
    }

    public domainOrNull(): string | null {
        return this.config.INBOX_EMAIL_DOMAIN;
    }
}
