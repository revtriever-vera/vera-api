import { DateUtil } from '../../../shared/utils/date.util';
import { DeliverySlot, NoticeCenterSettings } from './notices.types';

const DAY_MS: number = 86_400_000;
const NOON_UTC: string = 'T12:00:00Z';

type WindowSettings = Pick<NoticeCenterSettings, 'windowStartHour' | 'windowEndHour' | 'waitMinutes'>;

export function shiftDate(date: string, days: number): string {
    return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function startOfDate(timeZone: string, date: string): Date {
    let anchor: Date = new Date(`${date}${NOON_UTC}`);
    const seen: string = DateUtil.localDateIn(timeZone, anchor);
    if (seen !== date) {
        anchor = DateUtil.addHours(anchor, seen > date ? -24 : 24);
    }
    return DateUtil.startOfDayIn(timeZone, anchor);
}

export function localTimeOn(timeZone: string, date: string, minutes: number): Date {
    return DateUtil.addMinutes(startOfDate(timeZone, date), minutes);
}

export function openingOn(timeZone: string, date: string, settings: WindowSettings): DeliverySlot {
    return { date, at: DateUtil.addHours(startOfDate(timeZone, date), settings.windowStartHour) };
}

export function isInsideWindow(timeZone: string, now: Date, settings: WindowSettings): boolean {
    const start: Date = DateUtil.startOfDayIn(timeZone, now);
    const open: number = DateUtil.addHours(start, settings.windowStartHour).getTime();
    const close: number = DateUtil.addHours(start, settings.windowEndHour).getTime();
    return now.getTime() >= open && now.getTime() < close;
}

export function deliverySlot(timeZone: string, now: Date, settings: WindowSettings): DeliverySlot {
    const today: string = DateUtil.localDateIn(timeZone, now);
    const start: Date = startOfDate(timeZone, today);
    const open: number = DateUtil.addHours(start, settings.windowStartHour).getTime();
    const close: number = DateUtil.addHours(start, settings.windowEndHour).getTime();
    const candidate: number = Math.max(DateUtil.addMinutes(now, settings.waitMinutes).getTime(), open);
    if (candidate < close) {
        return { date: today, at: new Date(candidate) };
    }
    return openingOn(timeZone, shiftDate(today, 1), settings);
}
