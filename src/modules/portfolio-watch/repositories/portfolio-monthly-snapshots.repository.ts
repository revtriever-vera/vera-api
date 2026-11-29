import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    MonthlySnapshotEntry,
    MonthlySnapshotRow,
    PRUNE_BATCH,
    SNAPSHOT_HISTORY_LIMIT,
    SNAPSHOT_MONTH_LIMIT,
    SNAPSHOT_SOURCES,
    SnapshotSource
} from '../domain/portfolio-watch.types';

const DERIVED_SOURCES: SnapshotSource[] = [SNAPSHOT_SOURCES.rebuilt, SNAPSHOT_SOURCES.report];

@Injectable()
export class PortfolioMonthlySnapshotsRepository extends TenantRepository<'PortfolioMonthlySnapshots'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PortfolioMonthlySnapshots');
    }

    public async replaceMonth(month: string, entries: readonly MonthlySnapshotEntry[]): Promise<void> {
        const companyId: string = this.companyId;
        await this.replaceRows(
            { companyId, month },
            entries.map((entry: MonthlySnapshotEntry) => ({ id: IdUtil.newId(), companyId, month, ...entry }))
        );
    }

    public async replaceDerivedOfMonth(month: string, entries: readonly MonthlySnapshotEntry[]): Promise<void> {
        const companyId: string = this.companyId;
        await this.replaceRows(
            { companyId, month, source: DERIVED_SOURCES },
            entries.map((entry: MonthlySnapshotEntry) => ({ id: IdUtil.newId(), companyId, month, ...entry }))
        );
    }

    public async liveKeys(): Promise<{ month: string; assetId: string }[]> {
        return this.selectScoped().select(['month', 'assetId']).where('source', '=', SNAPSHOT_SOURCES.live).execute();
    }

    public async listBySource(source: SnapshotSource): Promise<MonthlySnapshotRow[]> {
        return this.findMany({ source }, { limit: SNAPSHOT_HISTORY_LIMIT, orderBy: [{ property: 'month', direction: 'asc' }] });
    }

    public async removeDerivedMonthsExcept(keep: readonly string[]): Promise<number> {
        const kept: ReadonlySet<string> = new Set<string>(keep);
        const months: string[] = (await this.derivedMonths()).filter((month: string): boolean => !kept.has(month));
        let removed: number = 0;
        for (const month of months) {
            removed += await this.hardDeleteWhere({ month, source: DERIVED_SOURCES }, PRUNE_BATCH);
        }
        return removed;
    }

    private async derivedMonths(): Promise<string[]> {
        const rows: { month: string }[] = await this.selectScoped()
            .select('month')
            .distinct()
            .where('source', 'in', DERIVED_SOURCES)
            .execute();
        return rows.map((row: { month: string }): string => row.month);
    }

    public async pruneLiveBefore(month: string): Promise<number> {
        return this.hardDeleteWhere({ month: { '<': month }, source: SNAPSHOT_SOURCES.live }, PRUNE_BATCH);
    }

    public async eraseAll(): Promise<number> {
        return this.hardDeleteWhere({}, PRUNE_BATCH);
    }

    public async listHistory(): Promise<MonthlySnapshotRow[]> {
        return this.findMany(
            {},
            {
                limit: SNAPSHOT_HISTORY_LIMIT,
                orderBy: [
                    { property: 'month', direction: 'asc' },
                    { property: 'assetId', direction: 'asc' }
                ]
            }
        );
    }

    public async listByMonth(month: string): Promise<MonthlySnapshotRow[]> {
        return this.findMany({ month }, { limit: SNAPSHOT_MONTH_LIMIT, orderBy: [{ property: 'assetId', direction: 'asc' }] });
    }

    public async listPage(offset: number, limit: number): Promise<MonthlySnapshotRow[]> {
        return this.findMany(
            {},
            {
                limit,
                offset,
                orderBy: [
                    { property: 'month', direction: 'asc' },
                    { property: 'assetId', direction: 'asc' }
                ]
            }
        );
    }
}
