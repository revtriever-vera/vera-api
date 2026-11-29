import { LIST_ONLY_REASONS, ListOnlyReason, NoticeCenterSettings, NoticeRow } from './notices.types';
import { shiftDate } from './notice-window';

export interface DeliveryPlanInput {
    readonly today: string;
    readonly pending: readonly NoticeRow[];
    readonly sentToday: number;
    readonly sentInWeek: number;
    readonly settings: Pick<NoticeCenterSettings, 'enabled' | 'maxLines' | 'maxPerDay' | 'maxPerWeek'>;
}

export interface ListOnlyDecision {
    readonly ids: readonly string[];
    readonly reason: ListOnlyReason;
}

export interface DeliveryPlan {
    readonly send: readonly NoticeRow[];
    readonly expired: readonly string[];
    readonly listOnly: readonly ListOnlyDecision[];
    readonly tomorrow: readonly string[];
}

function byPriority(left: NoticeRow, right: NoticeRow): number {
    return left.priority - right.priority || left.createdAt.getTime() - right.createdAt.getTime();
}

function idsOf(rows: readonly NoticeRow[]): string[] {
    return rows.map((row: NoticeRow): string => row.id);
}

function due(row: NoticeRow, today: string): boolean {
    return row.deliverOn === null || row.deliverOn <= today;
}

function emptyPlan(expired: readonly string[]): DeliveryPlan {
    return { send: [], expired, listOnly: [], tomorrow: [] };
}

function dailyLimitPlan(live: readonly NoticeRow[], today: string, expired: readonly string[]): DeliveryPlan {
    const tomorrow: string = shiftDate(today, 1);
    const stillValid: NoticeRow[] = live.filter((row: NoticeRow): boolean => row.expiresOn >= tomorrow);
    const lost: NoticeRow[] = live.filter((row: NoticeRow): boolean => row.expiresOn < tomorrow);
    return {
        ...emptyPlan(expired),
        tomorrow: idsOf(stillValid),
        listOnly: [{ ids: idsOf(lost), reason: LIST_ONLY_REASONS.dailyLimit }]
    };
}

function sendPlan(live: readonly NoticeRow[], maxLines: number, expired: readonly string[]): DeliveryPlan {
    return {
        ...emptyPlan(expired),
        send: live.slice(0, maxLines),
        listOnly: [{ ids: idsOf(live.slice(maxLines)), reason: LIST_ONLY_REASONS.dailyLimit }]
    };
}

export function planDelivery(input: DeliveryPlanInput): DeliveryPlan {
    const eligible: NoticeRow[] = input.pending.filter((row: NoticeRow): boolean => due(row, input.today));
    const expired: string[] = idsOf(eligible.filter((row: NoticeRow): boolean => row.expiresOn < input.today));
    const live: NoticeRow[] = eligible.filter((row: NoticeRow): boolean => row.expiresOn >= input.today).sort(byPriority);
    if (live.length === 0) {
        return emptyPlan(expired);
    }
    if (!input.settings.enabled) {
        return { ...emptyPlan(expired), listOnly: [{ ids: idsOf(live), reason: LIST_ONLY_REASONS.deliveryDisabled }] };
    }
    if (input.sentToday >= input.settings.maxPerDay) {
        return dailyLimitPlan(live, input.today, expired);
    }
    if (input.sentInWeek >= input.settings.maxPerWeek) {
        return { ...emptyPlan(expired), listOnly: [{ ids: idsOf(live), reason: LIST_ONLY_REASONS.weeklyLimit }] };
    }
    return sendPlan(live, input.settings.maxLines, expired);
}
