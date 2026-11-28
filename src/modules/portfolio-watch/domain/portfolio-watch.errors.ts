import { AppError } from '../../../shared/errors/app.error';

export class InvalidAgendaWindowError extends AppError {
    public constructor(from: string, to: string) {
        super({
            code: 'portfolio_watch.invalid_agenda_window',
            status: 400,
            detail: 'The window must start on or before its last day and span at most 366 days.',
            meta: { from, to }
        });
    }
}

export class MonthlyReviewNotFoundError extends AppError {
    public constructor(month: string) {
        super({
            code: 'portfolio_watch.monthly_review_not_found',
            status: 404,
            detail: 'There is no monthly review for this month.',
            meta: { month }
        });
    }
}
