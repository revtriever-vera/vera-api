import { DateUtil } from '../../../shared/utils/date.util';
import { BalanceFields, balanceSchema, InvestmentBalance } from '../validation/investment-balances.schemas';
import { BalanceRow } from './investment-balances.types';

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
    return balanceSchema.parse({
        ...fieldsOf(row),
        id: row.id,
        group: row.group,
        currency: 'BRL',
        source: row.source,
        isGroupTotal: row.isGroupTotal
    });
}
