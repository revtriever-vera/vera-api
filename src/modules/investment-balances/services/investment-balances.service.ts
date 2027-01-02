import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { GroupedHolding, HoldingGroupsService, HoldingTarget } from '../../portfolio/services/holding-groups.service';
import { resolveEffectiveBalances, ResolvedBalance } from '../domain/effective-balances';
import {
    BalanceInsertInput,
    BatchBalanceInsertInput,
    GroupTotalDomainWrite,
    HoldingReplacementInput,
    InvestmentBalancesDomain,
    RequestBalanceRecord,
    resolveBalanceDate
} from '../domain/investment-balances.domain';
import {
    InvestmentBalanceGroupRequiredError,
    InvestmentBalanceNotFoundError,
    InvestmentBalanceTargetGroupMismatchError,
    InvestmentBalanceTargetNotFoundError
} from '../domain/investment-balances.errors';
import { BalanceGroup, BalanceRecord, BalanceSource } from '../domain/investment-balances.types';
import { replacedGroupItemsOf } from '../domain/replaced-group-items';
import {
    AddBalanceDto,
    BalanceBatchWrite,
    BalanceUndoResult,
    BalanceWrite,
    CorrectBalanceDto,
    GroupTotalWrite,
    InvestmentBalance,
    ReplacedTarget,
    SetGroupTotalDto,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

export { BALANCE_GROUPS, BALANCE_SOURCES, REPLACED_KINDS } from '../domain/investment-balances.types';
export type { RequestBalanceRecord } from '../domain/investment-balances.domain';
export type { BalanceGroup, BalanceRecord, BalanceSource, HoldingSnapshot, ReplacedKind } from '../domain/investment-balances.types';
export type {
    AddBalanceDto,
    BalanceBatchWrite,
    BalanceFields,
    BalanceRemoval,
    BalanceUndoRef,
    BalanceUndoResult,
    BalanceWrite,
    BatchUndoBalance,
    CorrectBalanceDto,
    GroupTotalWrite,
    InvestmentBalance,
    ReplacedGroupItem,
    ReplacedTarget,
    SetGroupTotalDto,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';

export interface BatchBalanceItem {
    readonly group: BalanceGroup;
    readonly valueMinor: number;
    readonly valueDate?: string;
    readonly name?: string | null;
    readonly bank?: string | null;
    readonly product?: string | null;
    readonly uncertain?: boolean;
}

function insertInputOf(input: AddBalanceDto, group: BalanceGroup): BalanceInsertInput {
    return {
        group,
        valueMinor: input.valueMinor,
        name: input.name,
        bank: input.bank,
        product: input.product,
        uncertain: input.uncertain,
        replaces: null,
        snapshot: null
    };
}

function replacementInputOf(input: AddBalanceDto, target: HoldingTarget, replaces: ReplacedTarget): HoldingReplacementInput {
    return { ...insertInputOf(input, target.group), replaces, snapshot: target.snapshot };
}

@Injectable()
export class InvestmentBalancesService {
    public constructor(
        private readonly balances: InvestmentBalancesDomain,
        private readonly timezones: CompanyTimezoneService,
        private readonly holdingGroups: HoldingGroupsService
    ) {}

    public async list(): Promise<InvestmentBalance[]> {
        const records: BalanceRecord[] = await this.balances.listRecords();
        if (!records.some((record: BalanceRecord): boolean => record.balance.replaces !== null)) {
            return records.map((record: BalanceRecord): InvestmentBalance => record.balance);
        }
        const targets: readonly HoldingTarget[] = await this.holdingGroups.listTargets();
        return resolveEffectiveBalances(records, targets).map((entry: ResolvedBalance): InvestmentBalance => entry.balance);
    }

    public async listRecords(): Promise<BalanceRecord[]> {
        return this.balances.listRecords();
    }

    public async lockWrites(): Promise<void> {
        await this.balances.lockWrites();
    }

    public async findByRequestId(requestId: string): Promise<RequestBalanceRecord[]> {
        return this.balances.findByRequestId(requestId);
    }

    public async today(): Promise<string> {
        return this.timezones.todayInCompany();
    }

    @UsingTransaction()
    public async add(input: AddBalanceDto, source: BalanceSource): Promise<BalanceWrite> {
        await this.balances.lockWrites();
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        if (input.replaces !== undefined) {
            const target: HoldingTarget = await this.requireTarget(input.replaces, input.group);
            return this.balances.replaceHolding(replacementInputOf(input, target, input.replaces), valueDate, source);
        }
        if (input.group === undefined) {
            throw new InvestmentBalanceGroupRequiredError();
        }
        return this.balances.insert(insertInputOf(input, input.group), valueDate, source);
    }

    @UsingTransaction()
    public async addBatch(
        items: readonly BatchBalanceItem[],
        source: BalanceSource,
        requestId: string | null = null
    ): Promise<BalanceBatchWrite> {
        await this.balances.lockWrites();
        const today: string = await this.timezones.todayInCompany();
        const resolved: BatchBalanceInsertInput[] = items.map((item: BatchBalanceItem): BatchBalanceInsertInput => ({
            ...item,
            valueDate: resolveBalanceDate(item.valueDate, today)
        }));
        return this.balances.insertBatch(resolved, source, requestId);
    }

    @UsingTransaction()
    public async setGroupTotal(input: SetGroupTotalDto, source: BalanceSource = 'manual'): Promise<GroupTotalWrite> {
        await this.balances.lockWrites();
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        const holdingsInGroup: readonly GroupedHolding[] = await this.holdingGroups.listInGroup(input.group);
        const written: GroupTotalDomainWrite = await this.balances.setGroupTotal(input, valueDate, source, holdingsInGroup);
        return {
            balance: written.balance,
            undo: written.undo,
            replacedItems: replacedGroupItemsOf(written.replacedRecords, holdingsInGroup)
        };
    }

    @UsingTransaction()
    public async correct(id: string, input: CorrectBalanceDto): Promise<BalanceWrite> {
        await this.balances.lockWrites();
        const valueDate: string = resolveBalanceDate(input.valueDate, await this.timezones.todayInCompany());
        const existing: BalanceRecord | null = await this.balances.findRecordById(id);
        if (existing === null) {
            throw new InvestmentBalanceNotFoundError();
        }
        if (existing.balance.replaces !== null) {
            const target: HoldingTarget = await this.requireTarget(existing.balance.replaces, undefined);
            return this.balances.correctReplacement(id, input, valueDate, target.group, target.snapshot);
        }
        return this.balances.correct(id, input, valueDate);
    }

    @UsingTransaction()
    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        if (undo.balanceIds !== undefined) {
            return this.balances.undo({ changeId: undo.changeId, balanceIds: undo.balanceIds });
        }
        if (undo.balanceId === undefined) {
            return { revertedIds: [], skippedIds: [] };
        }
        return this.balances.undo({ changeId: undo.changeId, balanceId: undo.balanceId });
    }

    private async requireTarget(target: ReplacedTarget, requestedGroup: BalanceGroup | undefined): Promise<HoldingTarget> {
        const found: HoldingTarget | null = await this.holdingGroups.findTarget(target.kind, target.id);
        if (found === null) {
            throw new InvestmentBalanceTargetNotFoundError(target.kind, target.id);
        }
        if (requestedGroup !== undefined && requestedGroup !== found.group) {
            throw new InvestmentBalanceTargetGroupMismatchError(requestedGroup, found.group);
        }
        return found;
    }
}
