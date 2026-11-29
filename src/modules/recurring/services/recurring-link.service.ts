import { Injectable } from '@nestjs/common';
import { RecurrenceTransaction, TransactionReaderService } from '../../transactions/services/transaction-reader.service';
import { SeriesCharges } from '../domain/recurring-alerts.types';
import { RecurringSeriesDomain } from '../domain/recurring-series.domain';
import { RecurringSeriesRecord, SERIES_STATUSES, SeriesStatus } from '../domain/recurring-series.types';
import { Cadence } from '../domain/recurring.types';
import { RecurringLogService } from './recurring-log.service';

export interface LinkableSeries {
    readonly id: string;
    readonly name: string;
    readonly status: SeriesStatus;
    readonly cadence: Cadence;
    readonly typicalAmountMinor: number;
    readonly minAmountMinor: number;
    readonly maxAmountMinor: number;
}

function toLinkable(record: RecurringSeriesRecord): LinkableSeries {
    return {
        id: record.id,
        name: record.name,
        status: record.status,
        cadence: record.cadence,
        typicalAmountMinor: record.typicalAmountMinor,
        minAmountMinor: record.minAmountMinor,
        maxAmountMinor: record.maxAmountMinor
    };
}

@Injectable()
export class RecurringLinkService {
    public constructor(
        private readonly series: RecurringSeriesDomain,
        private readonly transactions: TransactionReaderService,
        private readonly logs: RecurringLogService
    ) {}

    public async list(): Promise<LinkableSeries[]> {
        return (await this.series.list()).map(toLinkable);
    }

    public async find(id: string): Promise<LinkableSeries | null> {
        const record: RecurringSeriesRecord | null = await this.series.find(id);
        return record === null ? null : toLinkable(record);
    }

    /** Dates (YYYY-MM-DD, oldest first) of the transactions kept as a regular charge of each series. */
    public async chargeDatesOf(seriesIds: readonly string[]): Promise<Map<string, string[]>> {
        const dates: Map<string, string[]> = new Map<string, string[]>();
        if (seriesIds.length === 0) {
            return dates;
        }
        const charges: Map<string, SeriesCharges> = await this.series.chargesBySeries(seriesIds);
        const transactionIds: string[] = [...charges.values()].flatMap((entry: SeriesCharges): string[] => entry.chargeIds);
        const dateOf: Map<string, string> = new Map<string, string>(
            (await this.transactions.findForRecurrence(transactionIds)).map((row: RecurrenceTransaction): [string, string] => [
                row.id,
                row.date
            ])
        );
        for (const [seriesId, entry] of charges) {
            dates.set(seriesId, this.datesOf(entry, dateOf));
        }
        return dates;
    }

    /** Confirms a suggested series keeping what the detection found, so that a link to it does not vanish on the next detection. */
    public async confirmAsDetected(id: string): Promise<LinkableSeries> {
        await this.series.lockWrites();
        const current: RecurringSeriesRecord = await this.series.require(id);
        if (current.status !== SERIES_STATUSES.suggested) {
            return toLinkable(current);
        }
        const record: RecurringSeriesRecord = await this.series.confirm(
            id,
            { name: current.name, cadence: current.cadence, expectedDay: current.expectedDay, kind: current.kind },
            new Date()
        );
        this.logs.written('confirm_for_debt', id);
        return toLinkable(record);
    }

    private datesOf(entry: SeriesCharges, dateOf: ReadonlyMap<string, string>): string[] {
        const dates: string[] = [];
        for (const transactionId of entry.chargeIds) {
            const date: string | undefined = dateOf.get(transactionId);
            if (date !== undefined) {
                dates.push(date);
            }
        }
        return dates.sort((left: string, right: string): number => left.localeCompare(right));
    }
}
