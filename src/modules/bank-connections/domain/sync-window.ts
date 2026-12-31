import { addDays } from './date-math';

export const SYNC_OVERLAP_DAYS: number = 7;

export interface SyncWindow {
    readonly from: string;
    readonly to: string;
}

export function syncWindowOf(syncedThrough: string | null, today: string, initialHistoryDays: number): SyncWindow {
    const floor: string = addDays(today, -initialHistoryDays);
    if (syncedThrough === null) {
        return { from: floor > today ? today : floor, to: today };
    }
    const overlapped: string = addDays(syncedThrough, -SYNC_OVERLAP_DAYS);
    const bounded: string = overlapped < floor ? floor : overlapped;
    return { from: bounded > today ? today : bounded, to: today };
}
