import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { GroupedHolding, HoldingGroupsService, HoldingTarget } from '../../portfolio/services/holding-groups.service';
import {
    BalanceInsertInput,
    GroupTotalDomainWrite,
    HoldingReplacementInput,
    InvestmentBalancesDomain,
    resolveBalanceDate
} from '../domain/investment-balances.domain';
import {
    InvestmentBalanceGroupRequiredError,
    InvestmentBalanceTargetGroupMismatchError,
    InvestmentBalanceTargetNotFoundError
} from '../domain/investment-balances.errors';
import { BalanceGroup, BalanceSource } from '../domain/investment-balances.types';
import { replacedGroupItemsOf } from '../domain/replaced-group-items';
import {
    AddBalanceDto,
    BalanceUndoResult,
    BalanceWrite,
    GroupTotalWrite,
    InvestmentBalance,
    ReplacedTarget,
    SetGroupTotalDto,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

export { BALANCE_GROUPS, BALANCE_SOURCES, REPLACED_KINDS } from '../domain/investment-balances.types';
export type { BalanceGroup, BalanceSource, ReplacedKind } from '../domain/investment-balances.types';
export type {
    AddBalanceDto,
    BalanceFields,
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    CorrectBalanceDto,
    GroupTotalWrite,
    InvestmentBalance,
    ReplacedGroupItem,
    ReplacedTarget,
    SetGroupTotalDto,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

function insertInputOf(input: AddBalanceDto, group: BalanceGroup): BalanceInsertInput {
    return {
        group,
        valueMinor: input.valueMinor,
        name: input.name,
        bank: input.bank,
        product: input.product,
        uncertain: input.uncertain,
        replaces: null
    };
}

function replacementInputOf(input: AddBalanceDto, group: BalanceGroup, replaces: ReplacedTarget): HoldingReplacementInput {
    return { ...insertInputOf(input, group), replaces };
}

@Injectable()
export class InvestmentBalancesService {
    public constructor(
        private readonly balances: InvestmentBalancesDomain,
        private readonly timezones: CompanyTimezoneService,
        private readonly holdingGroups: HoldingGroupsService
    ) {}

    public async list(): Promise<InvestmentBalance[]> {
        return this.balances.list();
    }

    @UsingTransaction()
    public async add(input: AddBalanceDto, source: BalanceSource): Promise<BalanceWrite> {
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        if (input.replaces !== undefined) {
            const group: BalanceGroup = await this.resolveTargetGroup(input.replaces, input.group);
            return this.balances.replaceHolding(replacementInputOf(input, group, input.replaces), valueDate, source);
        }
        if (input.group === undefined) {
            throw new InvestmentBalanceGroupRequiredError();
        }
        return this.balances.insert(insertInputOf(input, input.group), valueDate, source);
    }

    public async setGroupTotal(input: SetGroupTotalDto, source: BalanceSource = 'manual'): Promise<GroupTotalWrite> {
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        const holdingsInGroup: readonly GroupedHolding[] = await this.holdingGroups.listInGroup(input.group);
        const written: GroupTotalDomainWrite = await this.writeGroupTotal(input, valueDate, source);
        return {
            balance: written.balance,
            undo: written.undo,
            replacedItems: replacedGroupItemsOf(written.replacedBalances, holdingsInGroup)
        };
    }

    @UsingTransaction()
    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        return this.balances.undo(undo);
    }

    @UsingTransaction()
    private async writeGroupTotal(input: SetGroupTotalDto, valueDate: string, source: BalanceSource): Promise<GroupTotalDomainWrite> {
        return this.balances.setGroupTotal(input, valueDate, source);
    }

    private async resolveTargetGroup(target: ReplacedTarget, requestedGroup: BalanceGroup | undefined): Promise<BalanceGroup> {
        const found: HoldingTarget | null = await this.holdingGroups.findTarget(target.kind, target.id);
        if (found === null) {
            throw new InvestmentBalanceTargetNotFoundError(target.kind, target.id);
        }
        if (requestedGroup !== undefined && requestedGroup !== found.group) {
            throw new InvestmentBalanceTargetGroupMismatchError(requestedGroup, found.group);
        }
        return found.group;
    }
}
