import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { PortfolioMonthlySnapshotsRepository } from '../repositories/portfolio-monthly-snapshots.repository';
import {
    completeLiveEntries,
    monthsBefore,
    photographedMonthEntriesOf,
    priceQualityOf,
    snapshotSourceOf
} from './monthly-snapshot-entries';
import { DatedPrice } from './history-rebuild.types';
import { MonthlySnapshotEntry, MonthlySnapshotRow, SNAPSHOT_RETENTION_MONTHS, SNAPSHOT_SOURCES } from './portfolio-watch.types';

function entryOf(row: MonthlySnapshotRow): MonthlySnapshotEntry {
    return {
        assetId: row.assetId,
        holdingKind: row.holdingKind,
        classId: row.classId,
        quantity: row.quantity,
        price: row.price,
        priceDate: row.priceDate === null ? null : DateUtil.onlyLocalDateString(new Date(row.priceDate)),
        valueMinor: Number(row.valueMinor),
        currency: row.currency,
        source: snapshotSourceOf(row.source),
        priceQuality: priceQualityOf(row.priceQuality),
        notClosing: row.notClosing
    };
}

function entriesByMonthOf(rows: readonly MonthlySnapshotRow[]): Map<string, MonthlySnapshotEntry[]> {
    const byMonth: Map<string, MonthlySnapshotEntry[]> = new Map<string, MonthlySnapshotEntry[]>();
    for (const row of rows) {
        const entries: MonthlySnapshotEntry[] = byMonth.get(row.month) ?? [];
        entries.push(entryOf(row));
        byMonth.set(row.month, entries);
    }
    return byMonth;
}

@Injectable()
export class PortfolioMonthlySnapshotDomain {
    public constructor(private readonly snapshots: PortfolioMonthlySnapshotsRepository) {}

    @UsingTransaction()
    public async saveMonth(month: string, entries: readonly MonthlySnapshotEntry[]): Promise<void> {
        await this.snapshots.replaceMonth(month, entries);
        await this.snapshots.pruneLiveBefore(monthsBefore(month, SNAPSHOT_RETENTION_MONTHS));
    }

    @UsingTransaction()
    public async replaceHistory(byMonth: ReadonlyMap<string, readonly MonthlySnapshotEntry[]>): Promise<string[]> {
        const live: Map<string, MonthlySnapshotEntry[]> = entriesByMonthOf(await this.snapshots.listBySource(SNAPSHOT_SOURCES.live));
        const written: string[] = [];
        const completed: string[] = [];
        for (const [month, entries] of byMonth) {
            const photographed: MonthlySnapshotEntry[] | undefined = live.get(month);
            if (photographed === undefined) {
                await this.snapshots.replaceMonth(month, entries);
                written.push(month);
                continue;
            }
            await this.snapshots.replaceDerivedOfMonth(month, photographedMonthEntriesOf(entries, photographed));
            completed.push(month);
        }
        await this.snapshots.removeDerivedMonthsExcept([...written, ...completed]);
        return written;
    }

    public async reportPrices(): Promise<Map<string, Map<string, DatedPrice>>> {
        const rows: MonthlySnapshotRow[] = await this.snapshots.listBySource(SNAPSHOT_SOURCES.report);
        const byMonth: Map<string, Map<string, DatedPrice>> = new Map<string, Map<string, DatedPrice>>();
        for (const row of rows) {
            if (row.price === null || row.priceDate === null) {
                continue;
            }
            const prices: Map<string, DatedPrice> = byMonth.get(row.month) ?? new Map<string, DatedPrice>();
            prices.set(row.assetId, { price: row.price, priceDate: DateUtil.onlyLocalDateString(new Date(row.priceDate)) });
            byMonth.set(row.month, prices);
        }
        return byMonth;
    }

    public async history(): Promise<Map<string, MonthlySnapshotEntry[]>> {
        return entriesByMonthOf(await this.snapshots.listHistory());
    }

    public async entriesOf(month: string): Promise<MonthlySnapshotEntry[]> {
        const rows: MonthlySnapshotRow[] = await this.snapshots.listByMonth(month);
        return rows.map(entryOf);
    }

    public async completeLiveEntriesOf(month: string): Promise<MonthlySnapshotEntry[]> {
        return completeLiveEntries(await this.entriesOf(month));
    }

    public async listPage(offset: number, limit: number): Promise<MonthlySnapshotRow[]> {
        return this.snapshots.listPage(offset, limit);
    }

    public async eraseAll(): Promise<number> {
        return this.snapshots.eraseAll();
    }
}
