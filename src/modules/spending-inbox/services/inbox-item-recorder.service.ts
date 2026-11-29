import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { NewItemInput, StoredItem } from '../domain/spending-inbox.types';

const MS_PER_DAY: number = 86_400_000;

@Injectable()
export class InboxItemRecorder {
    public constructor(
        private readonly items: InboxItemDomain,
        private readonly timezones: CompanyTimezoneService,
        @Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>
    ) {}

    public expiryOf(now: Date): Date {
        return new Date(now.getTime() + this.config.INBOX_RETENTION_DAYS * MS_PER_DAY);
    }

    @UsingTransaction()
    public async record(input: NewItemInput, now: Date): Promise<StoredItem | null> {
        const since: Date = DateUtil.startOfDayIn(await this.timezones.timezoneOfCompany(), now);
        return this.items.createWithinQuota(input, { since, limit: this.config.INBOX_DAILY_LIMIT });
    }
}
