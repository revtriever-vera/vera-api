import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { HISTORY_REBUILD_STATUSES, HistoryRebuildRow } from '../domain/history-rebuild.types';

@Injectable()
export class PortfolioHistoryRebuildsRepository extends BareTenantRepository<'PortfolioHistoryRebuilds'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PortfolioHistoryRebuilds');
    }

    public async current(): Promise<HistoryRebuildRow | null> {
        return this.findOne({});
    }

    public async markQueued(now: Date): Promise<void> {
        await this.upsertRow(
            { id: IdUtil.newId(), companyId: this.companyId, status: HISTORY_REBUILD_STATUSES.queued, requestedAt: now, updatedAt: now },
            { columns: ['companyId'], update: { status: HISTORY_REBUILD_STATUSES.queued, requestedAt: now, updatedAt: now } }
        );
    }

    public async markRunning(now: Date): Promise<void> {
        await this.upsertRow(
            {
                id: IdUtil.newId(),
                companyId: this.companyId,
                status: HISTORY_REBUILD_STATUSES.running,
                requestedAt: now,
                startedAt: now,
                updatedAt: now
            },
            { columns: ['companyId'], update: { status: HISTORY_REBUILD_STATUSES.running, startedAt: now, updatedAt: now } }
        );
    }

    public async markReady(startedAt: Date, monthsWritten: number, now: Date): Promise<boolean> {
        const rows: HistoryRebuildRow[] = await this.updateManyRows(
            { status: HISTORY_REBUILD_STATUSES.running, requestedAt: { '<=': startedAt } },
            { status: HISTORY_REBUILD_STATUSES.ready, finishedAt: now, monthsWritten, updatedAt: now }
        );
        return rows.length > 0;
    }

    public async markFailed(now: Date): Promise<void> {
        await this.updateManyRows({}, { status: HISTORY_REBUILD_STATUSES.failed, finishedAt: now, updatedAt: now });
    }
}
