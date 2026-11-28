import { Selectable } from 'kysely';
import { PortfolioIncomeLedger, PortfolioMonthlySnapshots } from '../../../core/database/generated/database.types';

export type MonthlySnapshotRow = Selectable<PortfolioMonthlySnapshots>;
export type IncomeLedgerRow = Selectable<PortfolioIncomeLedger>;

export const SNAPSHOT_RETENTION_MONTHS: number = 36;
export const EXPORT_PAGE: number = 500;
export const PRUNE_BATCH: number = 500;
export const SNAPSHOT_MONTH_LIMIT: number = 5000;
export const SNAPSHOT_HISTORY_LIMIT: number = 50_000;
export const LEDGER_MONTH_LIMIT: number = 5000;

export const SNAPSHOT_SOURCES = { live: 'live', rebuilt: 'rebuilt', report: 'report' } as const;
export type SnapshotSource = (typeof SNAPSHOT_SOURCES)[keyof typeof SNAPSHOT_SOURCES];

export const PRICE_QUALITIES = { exact: 'exact', estimated: 'estimated', missing: 'missing' } as const;
export type PriceQuality = (typeof PRICE_QUALITIES)[keyof typeof PRICE_QUALITIES];

export interface MonthlySnapshotEntry {
    readonly assetId: string;
    readonly holdingKind: string;
    readonly classId: string | null;
    readonly quantity: string | null;
    readonly price: string | null;
    readonly priceDate: string | null;
    readonly valueMinor: number;
    readonly currency: string;
    readonly source: SnapshotSource;
    readonly priceQuality: PriceQuality;
    readonly notClosing: boolean;
}

export interface IncomeLedgerEntry {
    readonly eventId: string;
    readonly assetId: string;
    readonly quantityAtExDate: string;
    readonly amountMinor: number;
    readonly currency: string;
    readonly paymentDate: string | null;
}

export interface IncomeEventInput {
    readonly eventId: string;
    readonly assetId: string;
    readonly amountPerUnit: string;
    readonly currency: string;
    readonly paymentDate: string | null;
}
