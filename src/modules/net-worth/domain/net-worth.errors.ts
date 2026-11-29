import { AppError } from '../../../shared/errors/app.error';

export class NetWorthItemNotFoundError extends AppError {
    public constructor(itemId: string) {
        super({ code: 'net_worth.item_not_found', status: 404, detail: 'The net worth item does not exist.', meta: { itemId } });
    }
}

export class NetWorthValueNotPositiveError extends AppError {
    public constructor() {
        super({
            code: 'net_worth.value_not_positive',
            status: 422,
            detail: 'The value must be a positive amount in BRL cents, also for debts.'
        });
    }
}

export class NetWorthDateInFutureError extends AppError {
    public constructor(field: string, date: string) {
        super({
            code: 'net_worth.date_in_future',
            status: 422,
            detail: 'The date cannot be after today in the time zone of the company.',
            meta: { field, date }
        });
    }
}

export class NetWorthLimitReachedError extends AppError {
    public constructor(limit: number) {
        super({
            code: 'net_worth.limit_reached',
            status: 422,
            detail: 'The company reached the maximum number of active net worth items.',
            meta: { limit }
        });
    }
}

export class NetWorthHistoryMonthsOutOfRangeError extends AppError {
    public constructor(months: number, min: number, max: number) {
        super({
            code: 'net_worth.history_months_out_of_range',
            status: 422,
            detail: 'The number of months of the net worth history is out of the accepted range.',
            meta: { months, min, max }
        });
    }
}

export class NetWorthInstallmentsNotAllowedError extends AppError {
    public constructor(field: string, kind: string) {
        super({
            code: 'net_worth.installments_not_allowed',
            status: 422,
            detail: 'Only a debt takes installments, and a card installment debt cannot be linked to a recurring series.',
            meta: { field, kind }
        });
    }
}

export class NetWorthSeriesNotLinkableError extends AppError {
    public constructor(seriesId: string, reason: string) {
        super({
            code: 'net_worth.series_not_linkable',
            status: 422,
            detail: 'The recurring series does not exist in this company, was dismissed or stopped, or already pays another debt.',
            meta: { seriesId, reason }
        });
    }
}
