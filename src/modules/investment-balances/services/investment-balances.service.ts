import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentBalancesDomain, resolveBalanceDate } from '../domain/investment-balances.domain';
import { BalanceSource } from '../domain/investment-balances.types';
import {
    AddBalanceDto,
    BalanceUndoResult,
    BalanceWrite,
    InvestmentBalance,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

export { BALANCE_GROUPS, BALANCE_SOURCES } from '../domain/investment-balances.types';
export type { BalanceGroup, BalanceSource } from '../domain/investment-balances.types';
export type {
    AddBalanceDto,
    BalanceFields,
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    CorrectBalanceDto,
    InvestmentBalance,
    SetGroupTotalDto,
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
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        return this.balances.insert(input, valueDate, source, false);
    }

    @UsingTransaction()
    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        return this.balances.undo(undo);
    }
}
