import { describe, expect, it } from 'vitest';
import { deliverySlot, isInsideWindow, openingOn, shiftDate } from './notice-window';

const SETTINGS: { windowStartHour: number; windowEndHour: number; waitMinutes: number } = {
    windowStartHour: 9,
    windowEndHour: 21,
    waitMinutes: 10
};
const SAO_PAULO: string = 'America/Sao_Paulo';

describe('notice window', () => {
    it('sends a notice raised in the afternoon about ten minutes later, on the same local day', () => {
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-27T17:00:00Z'), SETTINGS)).toEqual({
            date: '2026-11-27',
            at: new Date('2026-11-27T17:10:00Z')
        });
    });

    it('holds a notice raised before 9h until 9h and one raised after 21h until 9h of the next day', () => {
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-27T09:00:00Z'), SETTINGS)).toEqual({
            date: '2026-11-27',
            at: new Date('2026-11-27T12:00:00Z')
        });
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-28T02:00:00Z'), SETTINGS)).toEqual({
            date: '2026-11-28',
            at: new Date('2026-11-28T12:00:00Z')
        });
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-27T23:55:00Z'), SETTINGS)).toEqual({
            date: '2026-11-28',
            at: new Date('2026-11-28T12:00:00Z')
        });
    });

    it('moves to the next morning when the ten minutes would cross 21h', () => {
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-27T23:55:00Z'), SETTINGS).date).toBe('2026-11-28');
        expect(deliverySlot(SAO_PAULO, new Date('2026-11-27T23:45:00Z'), SETTINGS).at).toEqual(new Date('2026-11-27T23:55:00Z'));
    });

    it('follows the time zone of the company', () => {
        expect(deliverySlot('Europe/Lisbon', new Date('2026-11-27T22:00:00Z'), SETTINGS)).toEqual({
            date: '2026-11-28',
            at: new Date('2026-11-28T09:00:00Z')
        });
    });

    it('knows whether an instant is inside the window and where the next morning opens', () => {
        expect(isInsideWindow(SAO_PAULO, new Date('2026-11-27T12:00:00Z'), SETTINGS)).toBe(true);
        expect(isInsideWindow(SAO_PAULO, new Date('2026-11-28T00:00:00Z'), SETTINGS)).toBe(false);
        expect(isInsideWindow(SAO_PAULO, new Date('2026-11-27T11:59:00Z'), SETTINGS)).toBe(false);
        expect(openingOn(SAO_PAULO, '2026-12-01', SETTINGS)).toEqual({ date: '2026-12-01', at: new Date('2026-12-01T12:00:00Z') });
        expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
        expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    });
});
