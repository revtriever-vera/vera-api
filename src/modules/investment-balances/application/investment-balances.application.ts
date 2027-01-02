import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentBalancesDomain, resolveBalanceDate } from '../domain/investment-balances.domain';
import { InvestmentBalancesService } from '../services/investment-balances.service';
import {
    AddBalanceDto,
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    CorrectBalanceDto,
    InvestmentBalance,
    SetGroupTotalDto,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

@Injectable()
export class InvestmentBalancesApplication {
    public constructor(
        private readonly balances: InvestmentBalancesDomain,
        private readonly service: InvestmentBalancesService,
        private readonly timezones: CompanyTimezoneService
    ) {}

    public async list(): Promise<InvestmentBalance[]> {
        return this.service.list();
    }

    public async add(input: AddBalanceDto): Promise<BalanceWrite> {
        return this.service.add(input, 'manual');
    }

    @UsingTransaction()
    public async setGroupTotal(input: SetGroupTotalDto): Promise<BalanceWrite> {
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        return this.balances.insert(input, valueDate, 'manual', true);
    }

    @UsingTransaction()
    public async correct(id: string, input: CorrectBalanceDto): Promise<BalanceWrite> {
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        return this.balances.correct(id, input, valueDate);
    }

    @UsingTransaction()
    public async remove(id: string): Promise<BalanceRemoval> {
        return this.balances.remove(id);
    }

    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        return this.service.undo(undo);
    }
}
