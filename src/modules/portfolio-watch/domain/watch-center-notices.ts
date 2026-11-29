import type { RaiseNoticeRequest } from '../../notices/services/notice-center.service';
import {
    AGENDA_ASSEMBLY_KIND,
    AGENDA_FIXED_INCOME_MATURITY,
    AGENDA_TREASURY_MATURITY,
    AgendaItem,
    ASSEMBLY_NOTICE_DAYS,
    isIncomeKind,
    MATURITY_NOTICE_WINDOW_DAYS,
    WATCH_NOTICE_TYPES
} from './portfolio-agenda.types';
import { addDaysTo, firstFilled, mergedAmount, watchNoticeKeyOf } from './watch-notice-entries';

const DAY_MS: number = 86_400_000;

export type WatchCenterNotice = Required<Pick<RaiseNoticeRequest, 'type' | 'key' | 'data' | 'expiresOn'>>;

interface NoticeMoment {
    readonly date: string;
    readonly days: number;
    readonly expiresOn: string;
}

export function daysFromTo(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function dataOf(item: AgendaItem, moment: NoticeMoment): Record<string, string> {
    return {
        name: item.name,
        date: moment.date,
        days: String(moment.days),
        paymentDate: item.paymentDate ?? '',
        amountPerUnit: item.amountPerUnit ?? '',
        amountForAccountMinor: item.amountForAccountMinor === null ? '' : String(item.amountForAccountMinor),
        currency: item.currency
    };
}

function noticeOf(type: string, item: AgendaItem, moment: NoticeMoment): WatchCenterNotice {
    return { type, key: watchNoticeKeyOf(type, item, moment.date), data: dataOf(item, moment), expiresOn: moment.expiresOn };
}

function isMaturity(item: AgendaItem): boolean {
    return item.kind === AGENDA_FIXED_INCOME_MATURITY || item.kind === AGENDA_TREASURY_MATURITY;
}

function maturityOf(item: AgendaItem, today: string): WatchCenterNotice[] {
    const days: number = daysFromTo(today, item.date);
    if (!isMaturity(item) || days < 0 || days > MATURITY_NOTICE_WINDOW_DAYS) {
        return [];
    }
    return [noticeOf(WATCH_NOTICE_TYPES.fixedIncomeMaturitySoon, item, { date: item.date, days, expiresOn: item.date })];
}

function assemblyOf(item: AgendaItem, today: string): WatchCenterNotice[] {
    if (item.kind !== AGENDA_ASSEMBLY_KIND || item.eventDate !== addDaysTo(today, ASSEMBLY_NOTICE_DAYS)) {
        return [];
    }
    const moment: NoticeMoment = { date: item.eventDate, days: ASSEMBLY_NOTICE_DAYS, expiresOn: item.eventDate };
    return [noticeOf(WATCH_NOTICE_TYPES.assemblySoon, item, moment)];
}

function incomeOf(item: AgendaItem, today: string): WatchCenterNotice[] {
    if (!isIncomeKind(item.kind)) {
        return [];
    }
    const notices: WatchCenterNotice[] = [];
    if (item.exDate === addDaysTo(today, 1)) {
        notices.push(noticeOf(WATCH_NOTICE_TYPES.exDateTomorrow, item, { date: item.exDate, days: 1, expiresOn: today }));
    }
    if (item.paymentDate === today) {
        notices.push(noticeOf(WATCH_NOTICE_TYPES.paymentToday, item, { date: today, days: 0, expiresOn: today }));
    }
    return notices;
}

function mergedMinor(first: Record<string, string>, second: Record<string, string>): string {
    const left: string = first['amountForAccountMinor'] ?? '';
    const right: string = second['amountForAccountMinor'] ?? '';
    if (left !== '' && right !== '' && first['currency'] === second['currency']) {
        return String(Number(left) + Number(right));
    }
    return firstFilled(left, right);
}

function merged(previous: WatchCenterNotice, next: WatchCenterNotice): WatchCenterNotice {
    return {
        ...previous,
        data: {
            ...previous.data,
            amountPerUnit: mergedAmount({ ...previous.data }, { ...next.data }),
            amountForAccountMinor: mergedMinor({ ...previous.data }, { ...next.data })
        }
    };
}

export function watchCenterNoticesOf(items: readonly AgendaItem[], today: string): WatchCenterNotice[] {
    const byKey: Map<string, WatchCenterNotice> = new Map();
    const all: WatchCenterNotice[] = items.flatMap((item: AgendaItem): WatchCenterNotice[] => [
        ...incomeOf(item, today),
        ...assemblyOf(item, today),
        ...maturityOf(item, today)
    ]);
    for (const notice of all) {
        const previous: WatchCenterNotice | undefined = byKey.get(notice.key);
        byKey.set(notice.key, previous === undefined ? notice : merged(previous, notice));
    }
    return [...byKey.values()];
}
