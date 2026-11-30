import { DateUtil } from '../../../shared/utils/date.util';
import { CLOSE_OUTCOMES, CloseOutcome, HISTORY_PERIODS, HistoryPeriod } from './market-data.types';

export const MISS_GRACE_DAYS: number = 7;
export const PERIOD_CLOSE_RETENTION_DAYS: number = 731;
export const WEEKLY_BUDGET_SHARE: number = 0.6;
export const FULL_BUDGET_SHARE: number = 1;

const DAYS_PER_WEEK: number = 7;
const WEEK_START_OFFSET: number = 4;

export interface DatedPrice {
    readonly date: string;
    readonly price: string;
    readonly adjustedPrice: string | null;
}

export interface ResolvedClose {
    readonly outcome: CloseOutcome;
    readonly point: DatedPrice | null;
}

export function shiftDays(date: string, days: number): string {
    return DateUtil.shiftIsoDate(date, days);
}

export function weekEndOf(date: string): string {
    return DateUtil.fridayOfWeek(date);
}

export function closedWeekEnds(count: number, now: Date): string[] {
    const today: string = DateUtil.todayInBrazil(now);
    const thisFriday: string = weekEndOf(today);
    const latest: string = thisFriday < today ? thisFriday : shiftDays(thisFriday, -DAYS_PER_WEEK);
    return Array.from({ length: count }, (_: unknown, index: number): string => shiftDays(latest, -DAYS_PER_WEEK * (count - 1 - index)));
}

export function periodStartOf(period: HistoryPeriod, date: string): string {
    return period === HISTORY_PERIODS.week ? shiftDays(date, -WEEK_START_OFFSET) : `${date.slice(0, 7)}-01`;
}

export function isPastGrace(date: string, now: Date): boolean {
    return DateUtil.todayInBrazil(now) > shiftDays(date, MISS_GRACE_DAYS);
}

function latestWithin(points: readonly DatedPrice[], start: string, end: string): DatedPrice | null {
    let found: DatedPrice | null = null;
    for (const point of points) {
        if (point.date >= start && point.date <= end && (found === null || point.date > found.date)) {
            found = point;
        }
    }
    return found;
}

export function resolveClose(points: readonly DatedPrice[], date: string, period: HistoryPeriod, now: Date): ResolvedClose {
    const found: DatedPrice | null = latestWithin(points, periodStartOf(period, date), date);
    if (found !== null) {
        return { outcome: CLOSE_OUTCOMES.found, point: found };
    }
    const laterData: boolean = points.some((point: DatedPrice): boolean => point.date > date);
    const missed: boolean = laterData || isPastGrace(date, now);
    return { outcome: missed ? CLOSE_OUTCOMES.neverAvailable : CLOSE_OUTCOMES.notYetAvailable, point: null };
}
