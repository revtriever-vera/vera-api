import { Injectable } from '@nestjs/common';
import { SustainCoverageMonthDomain } from '../domain/sustain-coverage-month.domain';

@Injectable()
export class SustainCoverageHistoryService {
    public constructor(private readonly months: SustainCoverageMonthDomain) {}

    /** Cobertura guardada de cada mês pedido, em pontos-base; o mês sem número fica fora do mapa. */
    public async ofMonths(months: readonly string[]): Promise<Map<string, number>> {
        return this.months.coverageByMonth(months);
    }
}
