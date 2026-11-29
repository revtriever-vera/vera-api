import { Injectable } from '@nestjs/common';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';

@Injectable()
export class SystemClockDriver extends TaxReportClockPort {
    public now(): Date {
        return new Date();
    }
}
