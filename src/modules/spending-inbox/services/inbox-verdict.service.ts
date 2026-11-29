import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { spendingInboxConfig } from '../config/spending-inbox.config';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { CHECK_REJECTIONS, CheckVerdict, InboxAddress } from '../domain/spending-inbox.types';
import { InboxAddressService } from './inbox-address.service';

@Injectable()
export class InboxVerdictService {
    public constructor(
        private readonly addresses: InboxAddressService,
        private readonly items: InboxItemDomain,
        private readonly timezones: CompanyTimezoneService,
        @Inject(spendingInboxConfig.KEY) private readonly config: ConfigType<typeof spendingInboxConfig>
    ) {}

    public async verdict(recipient: string, domain: string, rawSize: number, now: Date): Promise<CheckVerdict> {
        const address: InboxAddress | null = await this.addresses.resolve(recipient, domain);
        if (address === null) {
            return { decision: 'reject', reason: CHECK_REJECTIONS.unknownAddress };
        }
        if (!address.enabled) {
            return { decision: 'reject', reason: CHECK_REJECTIONS.disabled };
        }
        if (rawSize > this.config.INBOX_MAX_MESSAGE_BYTES) {
            return { decision: 'reject', reason: CHECK_REJECTIONS.tooLarge };
        }
        if (await this.reachedDailyLimit(address.companyId, now)) {
            return { decision: 'reject', reason: CHECK_REJECTIONS.dailyLimit };
        }
        return { decision: 'accept', companyId: address.companyId };
    }

    @AsCompany()
    private async reachedDailyLimit(_companyId: string, now: Date): Promise<boolean> {
        const since: Date = DateUtil.startOfDayIn(await this.timezones.timezoneOfCompany(), now);
        return (await this.items.countCreatedSince(since)) >= this.config.INBOX_DAILY_LIMIT;
    }
}
