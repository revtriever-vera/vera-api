import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { BalanceSource } from '../domain/investment-balances.types';
import {
    AddBalanceDto,
    BalanceUndoResult,
    BalanceWrite,
    InvestmentBalance,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

@Injectable()
export class InvestmentBalancesService {
    public constructor(
        private readonly balances: InvestmentBalancesDomain,
        private readonly timezones: CompanyTimezoneService
    ) {}

    public async list(): Promise<InvestmentBalance[]> {
        return this.balances.list();
    }

    @UsingTransaction()
    public async add(input: AddBalanceDto, source: BalanceSource): Promise<BalanceWrite> {
        return this.balances.insert(input, input.valueDate ?? (await this.timezones.todayInCompany()), source, false);
    }

    @UsingTransaction()
    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        return this.balances.undo(undo);
    }
}
