import { describe, expect, it } from 'vitest';
import { DeliveryPlan, DeliveryPlanInput, planDelivery } from './notice-plan';
import { NoticeRow } from './notices.types';

const TODAY: string = '2026-11-27';
const SETTINGS: DeliveryPlanInput['settings'] = { enabled: true, maxLines: 3, maxPerDay: 1, maxPerWeek: 3 };

function notice(id: string, priority: number, overrides: Partial<NoticeRow> = {}): NoticeRow {
    return {
        id,
        companyId: 'c',
        userId: 'u',
        type: 'probe',
        key: id,
        data: {},
        priority,
        status: 'pending',
        reason: null,
        expiresOn: TODAY,
        deliverOn: TODAY,
        sentOn: null,
        channel: null,
        messageId: null,
        seenAt: null,
        createdAt: new Date(`2026-11-27T1${String(priority)}:00:00Z`),
        updatedAt: new Date(),
        deletedAt: null,
        ...overrides
    };
}

function plan(pending: NoticeRow[], overrides: Partial<DeliveryPlanInput> = {}): DeliveryPlan {
    return planDelivery({ today: TODAY, pending, sentToday: 0, sentInWeek: 0, settings: SETTINGS, ...overrides });
}

function ids(rows: readonly NoticeRow[]): string[] {
    return rows.map((row: NoticeRow): string => row.id);
}

describe('planDelivery', () => {
    it('sends the three most important notices and keeps the fourth only in the list', () => {
        const result: DeliveryPlan = plan([notice('d', 6), notice('a', 1), notice('c', 4), notice('b', 2)]);
        expect(ids(result.send)).toEqual(['a', 'b', 'c']);
        expect(result.listOnly).toEqual([{ ids: ['d'], reason: 'daily_limit' }]);
    });

    it('drops an expired notice and leaves for later one scheduled for another day', () => {
        const result: DeliveryPlan = plan([
            notice('old', 1, { expiresOn: '2026-11-26' }),
            notice('later', 2, { deliverOn: '2026-11-28', expiresOn: '2026-11-30' }),
            notice('now', 3)
        ]);
        expect(result.expired).toEqual(['old']);
        expect(ids(result.send)).toEqual(['now']);
    });

    it('after the message of the day moves what is still valid tomorrow and keeps the rest only in the list', () => {
        const result: DeliveryPlan = plan([notice('today', 1), notice('week', 2, { expiresOn: '2026-11-30' })], { sentToday: 1 });
        expect(result.send).toEqual([]);
        expect(result.tomorrow).toEqual(['week']);
        expect(result.listOnly).toEqual([{ ids: ['today'], reason: 'daily_limit' }]);
    });

    it('after three messages in seven days keeps everything only in the list', () => {
        const result: DeliveryPlan = plan([notice('a', 1)], { sentInWeek: 3 });
        expect(result.send).toEqual([]);
        expect(result.listOnly).toEqual([{ ids: ['a'], reason: 'weekly_limit' }]);
    });

    it('with the delivery turned off sends nothing and says why', () => {
        const result: DeliveryPlan = plan([notice('a', 1)], { settings: { ...SETTINGS, enabled: false } });
        expect(result.send).toEqual([]);
        expect(result.listOnly).toEqual([{ ids: ['a'], reason: 'delivery_disabled' }]);
    });

    it('does nothing when nothing is due', () => {
        expect(plan([])).toEqual({ send: [], expired: [], listOnly: [], tomorrow: [] });
    });

    it('breaks a tie of priority by the order the notices were raised', () => {
        const first: NoticeRow = notice('first', 2, { createdAt: new Date('2026-11-27T10:00:00Z') });
        const second: NoticeRow = notice('second', 2, { createdAt: new Date('2026-11-27T11:00:00Z') });
        expect(ids(plan([second, first]).send)).toEqual(['first', 'second']);
    });
});
