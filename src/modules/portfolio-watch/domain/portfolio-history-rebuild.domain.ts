import { Injectable } from '@nestjs/common';
import { PortfolioHistoryRebuildsRepository } from '../repositories/portfolio-history-rebuilds.repository';
import {
    HISTORY_REBUILD_IDLE,
    HISTORY_REBUILD_STATUSES,
    HistoryRebuildRow,
    HistoryRebuildState,
    HistoryRebuildStatus,
    HistoryRebuildView
} from './history-rebuild.types';

const STATES: ReadonlySet<string> = new Set<string>(Object.values(HISTORY_REBUILD_STATUSES));

function isStatus(value: string): value is HistoryRebuildStatus {
    return STATES.has(value);
}

function stateOf(value: string): HistoryRebuildState {
    return isStatus(value) ? value : HISTORY_REBUILD_IDLE;
}

export function isBuilding(state: HistoryRebuildState): boolean {
    return state === HISTORY_REBUILD_STATUSES.queued || state === HISTORY_REBUILD_STATUSES.running;
}

@Injectable()
export class PortfolioHistoryRebuildDomain {
    public constructor(private readonly rebuilds: PortfolioHistoryRebuildsRepository) {}

    public async view(): Promise<HistoryRebuildView> {
        const row: HistoryRebuildRow | null = await this.rebuilds.current();
        if (row === null) {
            return { status: HISTORY_REBUILD_IDLE, building: false, requestedAt: null, finishedAt: null, monthsWritten: 0 };
        }
        const status: HistoryRebuildState = stateOf(row.status);
        return {
            status,
            building: isBuilding(status),
            requestedAt: new Date(row.requestedAt).toISOString(),
            finishedAt: row.finishedAt === null ? null : new Date(row.finishedAt).toISOString(),
            monthsWritten: row.monthsWritten
        };
    }

    public async markQueued(now: Date): Promise<void> {
        await this.rebuilds.markQueued(now);
    }

    public async markRunning(now: Date): Promise<void> {
        await this.rebuilds.markRunning(now);
    }

    public async markReady(startedAt: Date, monthsWritten: number, now: Date): Promise<boolean> {
        return this.rebuilds.markReady(startedAt, monthsWritten, now);
    }

    public async markFailed(now: Date): Promise<void> {
        await this.rebuilds.markFailed(now);
    }
}
