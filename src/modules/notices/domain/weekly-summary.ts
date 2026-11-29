import { AppLocale } from '../../../shared/i18n/locale';
import { DateUtil } from '../../../shared/utils/date.util';
import { ComposedLine, ComposedMessage, oneSentence } from './notice-message-compose';
import { localTimeOn, shiftDate } from './notice-window';
import { DeliverySlot, NoticeLine, NoticeSummaryChain } from './notices.types';

export const WEEKLY_SUMMARY_TYPE: string = 'weekly_summary';
export const WEEKLY_SUMMARY_TEMPLATE: string = 'notices-weekly-summary';
export const WEEKLY_SUMMARY_PRIORITY: number = 0;
export const LEGACY_WEEKLY_TYPES: readonly string[] = ['recurring_week', 'portfolio_weekly_changes'];
export const SUMMARY_MAX_EMPTY_WEEKS: number = 4;
export const SUMMARY_LOOKBACK_DAYS: number = 7;
export const SUMMARY_SLOT: number = 0;
const SUMMARY_MINUTES: number = 9 * 60 + 30;
const MONDAY: number = 1;
const DAYS_PER_WEEK: number = 7;
const FEED_PATH: string = '/';

export const INHERITED_DEFAULTS: Readonly<Record<string, readonly string[]>> = {
    [WEEKLY_SUMMARY_TYPE]: LEGACY_WEEKLY_TYPES
};

export type SummaryModule = 'portfolio' | 'spending';

export interface SummaryRequest {
    readonly companyId: string;
    readonly date: string;
    readonly timeZone: string;
    readonly locale: AppLocale;
    readonly now: Date;
}

export type SummaryLine = NoticeLine;

export type SummaryOutcome = 'sent' | 'notices_only' | 'empty';

export interface ChainPlan {
    readonly emptyWeeks: number;
    readonly next: string | null;
}

export function summarySlotOn(timeZone: string, date: string): DeliverySlot {
    return { date, at: localTimeOn(timeZone, date, SUMMARY_MINUTES) };
}

export function nextSummarySlot(timeZone: string, now: Date): DeliverySlot {
    const today: string = DateUtil.localDateIn(timeZone, now);
    const weekday: number = new Date(`${today}T00:00:00Z`).getUTCDay();
    const slot: DeliverySlot = summarySlotOn(timeZone, shiftDate(today, (MONDAY - weekday + DAYS_PER_WEEK) % DAYS_PER_WEEK));
    if (slot.at.getTime() > now.getTime()) {
        return slot;
    }
    return summarySlotOn(timeZone, shiftDate(slot.date, DAYS_PER_WEEK));
}

export function pendingRunOf(chain: NoticeSummaryChain | null, today: string): string | null {
    const scheduledFor: string | null = chain?.scheduledFor ?? null;
    if (scheduledFor === null || scheduledFor < today || (chain?.lastRunOn ?? '') >= scheduledFor) {
        return null;
    }
    return scheduledFor;
}

export function chainAfterRun(chain: NoticeSummaryChain, date: string, hadLines: boolean): ChainPlan {
    const emptyWeeks: number = hadLines ? 0 : chain.emptyWeeks + 1;
    return { emptyWeeks, next: emptyWeeks >= SUMMARY_MAX_EMPTY_WEEKS ? null : shiftDate(date, DAYS_PER_WEEK) };
}

const ALSO_COPY: Readonly<Record<AppLocale, (count: number) => string>> = {
    'pt-BR': (count: number): string =>
        count === 1 ? 'Também nesta semana: 1 aviso ficou no app.' : `Também nesta semana: ${String(count)} avisos ficaram no app.`,
    en: (count: number): string =>
        count === 1 ? 'Also this week: 1 notice stayed in the app.' : `Also this week: ${String(count)} notices stayed in the app.`
};

export function alsoThisWeekLine(count: number, locale: AppLocale): SummaryLine | null {
    return count <= 0 ? null : { text: ALSO_COPY[locale](count), path: FEED_PATH };
}

function summaryLineOf(line: SummaryLine): ComposedLine {
    return { noticeId: '', type: WEEKLY_SUMMARY_TYPE, group: 'weekly_summary', text: oneSentence(line.text), path: line.path };
}

export function composeSummary(notices: readonly ComposedLine[], lines: readonly SummaryLine[]): ComposedMessage {
    const all: ComposedLine[] = [...notices, ...lines.map(summaryLineOf)];
    return {
        title: oneSentence(all[0]?.text ?? ''),
        body: all.map((line: ComposedLine): string => line.text).join('\n'),
        lines: all
    };
}

export function linesOfBody(body: string, path: string = FEED_PATH): SummaryLine[] {
    return body
        .split('\n')
        .filter((text: string): boolean => text.trim().length > 0)
        .map((text: string): SummaryLine => ({ text, path }));
}
