import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';

const LOG_IDENTIFIER: string = 'portfolio-watch';
const HISTORY_IDENTIFIER: string = 'portfolio-history-rebuild';
const EVOLUTION_IDENTIFIER: string = 'portfolio-evolution';
const SIMULATION_IDENTIFIER: string = 'portfolio-simulation';

export interface EvolutionReadSummary {
    readonly status: string;
    readonly points: number;
    readonly months: number;
    readonly flows: number;
    readonly rebuildRequested: boolean;
    readonly durationMs: number;
}

export interface HistorySummary {
    readonly months: number;
    readonly skippedLive: number;
    readonly assets: number;
    readonly titles: number;
    readonly estimated: number;
    readonly missing: number;
    readonly notClosing: number;
    readonly durationMs: number;
    readonly followUp: boolean;
}

@Injectable()
export class PortfolioWatchLogService {
    public constructor(private readonly logService: LogService) {}

    public snapshotFanOut(companies: number): void {
        this.logService.info({ message: 'portfolio monthly snapshot fan-out queued', identifier: LOG_IDENTIFIER, meta: { companies } });
    }

    public snapshotSaved(month: string, assets: number, missingQuotes: number): void {
        this.logService.info({
            message: 'portfolio monthly snapshot saved',
            identifier: LOG_IDENTIFIER,
            meta: { month, assets, missingQuotes }
        });
    }

    public snapshotSkippedOutOfDay(today: string, requestedMonth: string | null): void {
        this.logService.info({
            message: 'portfolio monthly snapshot skipped: not the first day of the month, rebuild requested',
            identifier: LOG_IDENTIFIER,
            meta: { today, requestedMonth }
        });
    }

    public evolutionRead(summary: EvolutionReadSummary): void {
        this.logService.info({ message: 'portfolio evolution read', identifier: EVOLUTION_IDENTIFIER, meta: { ...summary } });
    }

    public simulationPricesSkipped(realMonths: number): void {
        this.logService.info({ message: 'portfolio simulation prices skipped', identifier: SIMULATION_IDENTIFIER, meta: { realMonths } });
    }

    public simulationPricesEnsured(assets: number, summary: Readonly<Record<string, number>>): void {
        this.logService.info({
            message: 'portfolio simulation prices ensured',
            identifier: SIMULATION_IDENTIFIER,
            meta: { assets, ...summary }
        });
    }

    public simulationRead(summary: Readonly<Record<string, number | string | null>>): void {
        this.logService.info({ message: 'portfolio simulation read', identifier: SIMULATION_IDENTIFIER, meta: { ...summary } });
    }

    public simulationPricesQueued(): void {
        this.logService.info({ message: 'portfolio simulation prices queued', identifier: SIMULATION_IDENTIFIER });
    }

    public historyQueued(): void {
        this.logService.info({ message: 'portfolio history rebuild queued', identifier: HISTORY_IDENTIFIER });
    }

    public historyStarted(): void {
        this.logService.info({ message: 'portfolio history rebuild started', identifier: HISTORY_IDENTIFIER });
    }

    public historyFinished(summary: HistorySummary): void {
        this.logService.info({ message: 'portfolio history rebuild finished', identifier: HISTORY_IDENTIFIER, meta: { ...summary } });
    }

    public historyNotClosing(assetId: string, months: number): void {
        this.logService.warn({
            message: 'portfolio history asset does not close',
            identifier: HISTORY_IDENTIFIER,
            meta: { assetId, months }
        });
    }

    public historyFailed(error: unknown): void {
        this.logService.error({ message: 'portfolio history rebuild exhausted', identifier: HISTORY_IDENTIFIER, error });
    }

    public incomeRecorded(recorded: boolean): void {
        this.logService.info({ message: 'portfolio income ledger entry', identifier: LOG_IDENTIFIER, meta: { recorded } });
    }

    public dailyFanOut(companies: number): void {
        this.logService.info({ message: 'portfolio daily notices fan-out queued', identifier: LOG_IDENTIFIER, meta: { companies } });
    }

    public dailyEvaluated(entries: number, emails: number): void {
        this.logService.info({ message: 'portfolio daily notices evaluated', identifier: LOG_IDENTIFIER, meta: { entries, emails } });
    }

    public dailyRaised(notices: number, raised: number): void {
        this.logService.info({ message: 'portfolio daily notices raised', identifier: LOG_IDENTIFIER, meta: { notices, raised } });
    }

    public weeklyFanOut(companies: number): void {
        this.logService.info({ message: 'portfolio weekly changes fan-out queued', identifier: LOG_IDENTIFIER, meta: { companies } });
    }

    public weeklyReplacedBySummary(): void {
        this.logService.info({ message: 'portfolio weekly changes replaced by the weekly summary', identifier: LOG_IDENTIFIER });
    }

    public weeklyEvaluated(items: number, emails: number): void {
        this.logService.info({ message: 'portfolio weekly changes evaluated', identifier: LOG_IDENTIFIER, meta: { items, emails } });
    }

    public reviewFanOut(companies: number): void {
        this.logService.info({ message: 'portfolio monthly review fan-out queued', identifier: LOG_IDENTIFIER, meta: { companies } });
    }

    public reviewSaved(month: string, recorded: boolean): void {
        this.logService.info({ message: 'portfolio monthly review saved', identifier: LOG_IDENTIFIER, meta: { month, recorded } });
    }

    public reviewAnnounced(withParagraph: boolean, emails: number): void {
        this.logService.info({
            message: 'portfolio monthly review announced',
            identifier: LOG_IDENTIFIER,
            meta: { withParagraph, emails }
        });
    }

    public reviewSkippedNoSnapshot(month: string): void {
        this.logService.warn({
            message: 'portfolio monthly review skipped: no complete snapshot at the end of the month',
            identifier: LOG_IDENTIFIER,
            meta: { month }
        });
    }
}
