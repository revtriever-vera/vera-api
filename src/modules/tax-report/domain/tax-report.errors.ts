import { AppError } from '../../../shared/errors/app.error';
import { YearRange } from './tax-report.types';

export class TaxReportYearOutOfRangeError extends AppError {
    public constructor(year: number, range: YearRange) {
        super({
            code: 'tax_report.year_out_of_range',
            status: 400,
            detail: 'The year must be between the year of the first operation of the account and the current year.',
            meta: { year, minYear: range.minYear, maxYear: range.maxYear }
        });
    }
}
