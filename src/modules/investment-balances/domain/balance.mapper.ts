import { DateUtil } from '../../../shared/utils/date.util';
import { HoldingSnapshot, positionSnapshotOf, titleSnapshotOf } from '../../portfolio/services/holding-groups.service';
import { BalanceFields, balanceSchema, InvestmentBalance } from '../validation/investment-balances.schemas';
import { BalanceRecord, BalanceRow, NewBalance } from './investment-balances.types';

export type BalanceSnapshotColumns = Pick<
    NewBalance,
    'replacesQuantity' | 'replacesAveragePrice' | 'replacesAppliedMinor' | 'replacesAppliedAt' | 'replacesCurrency'
>;

const EMPTY_SNAPSHOT_COLUMNS: BalanceSnapshotColumns = {
    replacesQuantity: null,
    replacesAveragePrice: null,
    replacesAppliedMinor: null,
    replacesAppliedAt: null,
    replacesCurrency: null
};

export function snapshotColumnsOf(snapshot: HoldingSnapshot | null): BalanceSnapshotColumns {
    if (snapshot === null) {
        return EMPTY_SNAPSHOT_COLUMNS;
    }
    if (snapshot.kind === 'position') {
        return { ...EMPTY_SNAPSHOT_COLUMNS, replacesQuantity: snapshot.quantity, replacesAveragePrice: snapshot.averagePrice };
    }
    return {
        ...EMPTY_SNAPSHOT_COLUMNS,
        replacesAppliedMinor: snapshot.appliedMinor,
        replacesAppliedAt: snapshot.appliedAt,
        replacesCurrency: snapshot.currency
    };
}

export function snapshotOf(row: BalanceRow): HoldingSnapshot | null {
    if (row.replacesKind === 'position' && row.replacesQuantity !== null) {
        return positionSnapshotOf(row.replacesQuantity, row.replacesAveragePrice);
    }
    if (
        row.replacesKind === 'fixed_income' &&
        row.replacesAppliedMinor !== null &&
        row.replacesAppliedAt !== null &&
        row.replacesCurrency !== null
    ) {
        const appliedAt: string = DateUtil.onlyLocalDateString(row.replacesAppliedAt).padStart(10, '0');
        return titleSnapshotOf(Number(row.replacesAppliedMinor), appliedAt, row.replacesCurrency);
    }
    return null;
}

export function fieldsOf(row: BalanceRow): BalanceFields {
    return {
        name: row.name,
        bank: row.bank,
        product: row.product,
        uncertain: row.uncertain,
        valueMinor: Number(row.valueMinor),
        valueDate: DateUtil.onlyLocalDateString(row.valueDate).padStart(10, '0')
    };
}

export function balanceOf(row: BalanceRow): InvestmentBalance {
    const replaces: { readonly kind: string; readonly id: string } | null =
        row.replacesKind !== null && row.replacesId !== null ? { kind: row.replacesKind, id: row.replacesId } : null;
    return balanceSchema.parse({
        ...fieldsOf(row),
        id: row.id,
        group: row.group,
        currency: 'BRL',
        source: row.source,
        isGroupTotal: row.isGroupTotal,
        replaces
    });
}

export function recordOf(row: BalanceRow): BalanceRecord {
    return { balance: balanceOf(row), snapshot: snapshotOf(row) };
}
