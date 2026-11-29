import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { DateUtil } from '../../../shared/utils/date.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { noticesConfig } from '../config/notices.config';
import { deliverySlot, isInsideWindow, openingOn, shiftDate } from '../domain/notice-window';
import { DeliverySlot, NoticeCenterSettings } from '../domain/notices.types';
import { NoticeClock } from './notice-clock.service';
import { NoticeDeliveryPublisher } from './notice-delivery-publisher.service';

export interface NoticeMoment {
    readonly now: Date;
    readonly timeZone: string;
    readonly today: string;
}

@Injectable()
export class NoticeScheduleService {
    public constructor(
        private readonly clock: NoticeClock,
        private readonly timezones: CompanyTimezoneService,
        private readonly publisher: NoticeDeliveryPublisher,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public get settings(): NoticeCenterSettings {
        return this.config.center;
    }

    public async moment(): Promise<NoticeMoment> {
        const now: Date = this.clock.now();
        const timeZone: string = await this.timezones.timezoneOfCompany();
        return { now, timeZone, today: DateUtil.localDateIn(timeZone, now) };
    }

    public nextSlot(moment: NoticeMoment): DeliverySlot {
        return deliverySlot(moment.timeZone, moment.now, this.config.center);
    }

    public tomorrowSlot(moment: NoticeMoment): DeliverySlot {
        return openingOn(moment.timeZone, shiftDate(moment.today, 1), this.config.center);
    }

    public isOpen(moment: NoticeMoment): boolean {
        return isInsideWindow(moment.timeZone, moment.now, this.config.center);
    }

    public async schedule(companyId: string, userId: string, slot: DeliverySlot, moment: NoticeMoment): Promise<void> {
        await this.publisher.schedule(companyId, userId, slot, moment.now);
    }
}
