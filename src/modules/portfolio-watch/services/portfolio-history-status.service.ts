import { Injectable } from '@nestjs/common';
import { HistoryRebuildView } from '../domain/history-rebuild.types';
import { PortfolioHistoryRebuildDomain } from '../domain/portfolio-history-rebuild.domain';

export type { HistoryRebuildState, HistoryRebuildView } from '../domain/history-rebuild.types';

@Injectable()
export class PortfolioHistoryStatusService {
    public constructor(private readonly rebuilds: PortfolioHistoryRebuildDomain) {}

    public async current(): Promise<HistoryRebuildView> {
        return this.rebuilds.view();
    }
}
