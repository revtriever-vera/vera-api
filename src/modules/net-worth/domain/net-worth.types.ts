import { Insertable, Selectable, Updateable } from 'kysely';
import { NetWorthItems, NetWorthItemValues } from '../../../core/database/generated/database.types';

export type NetWorthItemRow = Selectable<NetWorthItems>;
export type NewNetWorthItem = Insertable<NetWorthItems>;
export type NetWorthItemPatch = Updateable<NetWorthItems>;
export type NetWorthItemValueRow = Selectable<NetWorthItemValues>;
export type NewNetWorthItemValue = Insertable<NetWorthItemValues>;

export const NET_WORTH_SIDES = {
    asset: 'asset',
    debt: 'debt'
} as const;

export type NetWorthSide = (typeof NET_WORTH_SIDES)[keyof typeof NET_WORTH_SIDES];

export const NET_WORTH_KINDS = {
    fgts: 'fgts',
    pensionPgbl: 'pension_pgbl',
    pensionVgbl: 'pension_vgbl',
    realEstate: 'real_estate',
    vehicle: 'vehicle',
    otherAsset: 'other_asset',
    mortgage: 'mortgage',
    vehicleLoan: 'vehicle_loan',
    personalLoan: 'personal_loan',
    cardInstallments: 'card_installments',
    otherDebt: 'other_debt'
} as const;

export type NetWorthKind = (typeof NET_WORTH_KINDS)[keyof typeof NET_WORTH_KINDS];

export const NET_WORTH_KIND_LIST = [
    NET_WORTH_KINDS.fgts,
    NET_WORTH_KINDS.realEstate,
    NET_WORTH_KINDS.vehicle,
    NET_WORTH_KINDS.pensionPgbl,
    NET_WORTH_KINDS.pensionVgbl,
    NET_WORTH_KINDS.otherAsset,
    NET_WORTH_KINDS.mortgage,
    NET_WORTH_KINDS.vehicleLoan,
    NET_WORTH_KINDS.personalLoan,
    NET_WORTH_KINDS.cardInstallments,
    NET_WORTH_KINDS.otherDebt
] as const;

export const NET_WORTH_ITEM_CURRENCY = 'BRL';
export const MAX_ACTIVE_ITEMS_PER_COMPANY = 50;
export const MAX_LISTED_ITEMS = 1000;
export const MAX_LISTED_VALUES = 50_000;
export const MAX_ITEM_NAME_LENGTH = 60;
export const SHORT_STALE_DAYS = 90;
export const LONG_STALE_DAYS = 365;
export const ESTIMATE_MAX_AGE_DAYS = 365;
export const MIN_INSTALLMENTS_LEFT = 1;
export const MAX_INSTALLMENTS_LEFT = 1200;
export const MAX_SUGGESTED_SERIES = 3;
export const UNLINKABLE_REASONS = {
    notFound: 'not_found',
    alreadyLinked: 'already_linked'
} as const;

export interface NetWorthValue {
    readonly valueDate: string;
    readonly valueMinor: number;
    readonly installmentsLeft: number | null;
}

export interface NetWorthItem {
    readonly id: string;
    readonly kind: NetWorthKind;
    readonly name: string | null;
    readonly holderUserId: string | null;
    readonly endedOn: string | null;
    readonly installmentMinor: number | null;
    readonly recurringSeriesId: string | null;
    readonly values: readonly NetWorthValue[];
    readonly createdAt: Date;
}

export interface NewNetWorthItemData {
    readonly kind: NetWorthKind;
    readonly name: string | null;
    readonly holderUserId: string | null;
    readonly installmentMinor: number | null;
    readonly value: NetWorthValue;
}

export interface NetWorthItemChanges {
    readonly name?: string | null;
    readonly holderUserId?: string | null;
    readonly endedOn?: string | null;
    readonly installmentMinor?: number | null;
    readonly recurringSeriesId?: string | null;
}

export interface CreateNetWorthItemInput {
    readonly kind: NetWorthKind;
    readonly valueMinor: number;
    readonly valueDate?: string;
    readonly name?: string | null;
    readonly holderUserId?: string | null;
    readonly installmentMinor?: number | null;
    readonly installmentsLeft?: number | null;
}

export interface AddNetWorthValueInput {
    readonly valueMinor: number;
    readonly valueDate?: string;
    readonly installmentsLeft?: number | null;
}

export interface UpdateNetWorthItemInput {
    readonly name?: string | null;
    readonly holderUserId?: string | null;
    readonly endedOn?: string | null;
    readonly installmentMinor?: number | null;
    readonly recurringSeriesId?: string | null;
}

export interface SeriesLink {
    readonly broken: boolean;
    readonly chargeDates: readonly string[];
}

export interface DebtLinks {
    readonly today: string;
    readonly series: ReadonlyMap<string, SeriesLink>;
}

export interface DebtEstimate {
    readonly informedMinor: number;
    readonly estimatedMinor: number | null;
    readonly paidInstallmentsSince: number;
    readonly installmentsLeftNow: number | null;
    readonly linkBroken: boolean;
}

export interface SeriesCandidate {
    readonly id: string;
    readonly name: string;
    readonly status: string;
    readonly cadence: string;
    readonly typicalAmountMinor: number;
    readonly minAmountMinor: number;
    readonly maxAmountMinor: number;
}
export const DEFAULT_HISTORY_MONTHS = 12;
export const MIN_HISTORY_MONTHS = 1;
export const MAX_HISTORY_MONTHS = 36;
