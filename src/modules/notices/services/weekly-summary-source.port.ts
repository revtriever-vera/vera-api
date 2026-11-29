import type { SummaryLine, SummaryModule, SummaryRequest } from '../domain/weekly-summary';

export type { SummaryLine, SummaryModule, SummaryRequest } from '../domain/weekly-summary';

/** Uma origem de linhas do resumo da semana. Cada módulo registra a sua como provider; a central acha todas pelo DiscoveryService. */
export abstract class WeeklySummarySourcePort {
    public abstract readonly module: SummaryModule;
    public abstract readonly order: number;
    public abstract companyIdsWithData(): Promise<readonly string[]>;
    public abstract linesFor(request: SummaryRequest): Promise<SummaryLine[]>;
}
