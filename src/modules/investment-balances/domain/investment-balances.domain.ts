import { Injectable } from '@nestjs/common';
import { IdUtil } from '../../../shared/utils/id.util';
import { InvestmentBalanceChangesRepository } from '../repositories/investment-balance-changes.repository';
import { InvestmentBalancesRepository } from '../repositories/investment-balances.repository';
import {
    AddBalanceDto,
    BalanceFields,
    BalanceInverse,
    balanceInverseSchema,
    BalanceRemoval,
    BalanceUndoResult,
    BalanceWrite,
    CorrectBalanceDto,
    InvestmentBalance,
    UndoBalanceDto
} from '../validation/investment-balances.schemas';
import { balanceOf, fieldsOf } from './balance.mapper';
import { InvestmentBalanceNotFoundError } from './investment-balances.errors';
import { BalanceChangeRow, BalanceRow, BalanceSource } from './investment-balances.types';

export type PendingBalanceChange = { readonly balanceId: string } & BalanceInverse;

function skipped(balanceId: string): BalanceUndoResult {
    return { revertedIds: [], skippedIds: [balanceId] };
}

function requireBalance(row: BalanceRow | null): BalanceRow {
    if (!row) {
        throw new InvestmentBalanceNotFoundError();
    }
    return row;
}

@Injectable()
export class InvestmentBalancesDomain {
    public constructor(
        private readonly balances: InvestmentBalancesRepository,
        private readonly changes: InvestmentBalanceChangesRepository
    ) {}

    public async list(): Promise<InvestmentBalance[]> {
        return (await this.balances.list()).map(balanceOf);
    }

    public async hasAny(): Promise<boolean> {
        return (await this.balances.findOne({})) !== null;
    }

    public async pendingChange(): Promise<PendingBalanceChange | null> {
        const change: BalanceChangeRow | null = await this.changes.findOne({});
        if (change?.inverse === undefined || change.inverse === null) {
            return null;
        }
        return { balanceId: change.balanceId, ...balanceInverseSchema.parse(change.inverse) };
    }

    public async insert(input: AddBalanceDto, valueDate: string, source: BalanceSource, isGroupTotal: boolean): Promise<BalanceWrite> {
        const undo: UndoBalanceDto = await this.begin(IdUtil.newId());
        const replacedIds: string[] = isGroupTotal ? await this.balances.replaceGroup(input.group, undo.changeId) : [];
        const row: BalanceRow = await this.balances.insert(undo, {
            group: input.group,
            name: input.name ?? null,
            bank: input.bank ?? null,
            product: input.product ?? null,
            valueMinor: input.valueMinor,
            valueDate,
            uncertain: input.uncertain ?? false,
            source,
            isGroupTotal
        });
        await this.changes.save(undo, { kind: 'insert', replacedIds });
        return { balance: balanceOf(row), undo };
    }

    public async correct(id: string, input: CorrectBalanceDto, valueDate: string): Promise<BalanceWrite> {
        const undo: UndoBalanceDto = await this.begin(id);
        const previous: BalanceFields = fieldsOf(requireBalance(await this.balances.findById(id)));
        const row: BalanceRow = requireBalance(
            await this.balances.update(id, {
                name: input.name,
                bank: input.bank,
                product: input.product,
                uncertain: input.uncertain,
                valueMinor: input.valueMinor,
                valueDate,
                changeId: undo.changeId
            })
        );
        await this.changes.save(undo, { kind: 'correct', previous });
        return { balance: balanceOf(row), undo };
    }

    public async remove(id: string): Promise<BalanceRemoval> {
        const undo: UndoBalanceDto = await this.begin(id);
        requireBalance(await this.balances.discard(undo));
        await this.changes.save(undo, { kind: 'remove' });
        return { undo };
    }

    public async undo(undo: UndoBalanceDto): Promise<BalanceUndoResult> {
        const change: BalanceChangeRow | undefined = await this.changes.lock(undo);
        if (!change) {
            return skipped(undo.balanceId);
        }
        if (change.inverse === null) {
            return { revertedIds: [], skippedIds: [] };
        }
        const result: BalanceUndoResult = await this.reverse(change, balanceInverseSchema.parse(change.inverse));
        await this.changes.consume(change.id);
        return result;
    }

    private async begin(balanceId: string): Promise<UndoBalanceDto> {
        const undo: UndoBalanceDto = { balanceId, changeId: IdUtil.newId() };
        await this.changes.begin(undo);
        return undo;
    }

    private async reverse(undo: UndoBalanceDto, inverse: BalanceInverse): Promise<BalanceUndoResult> {
        if (inverse.kind === 'remove') {
            return this.restore([undo.balanceId], undo.changeId);
        }
        const previous: BalanceFields | null = inverse.kind === 'correct' ? inverse.previous : null;
        if (!(await this.balances.reverseWrite(undo, previous))) {
            return skipped(undo.balanceId);
        }
        const restored: BalanceUndoResult = await this.restore(inverse.kind === 'insert' ? inverse.replacedIds : [], undo.changeId);
        return { revertedIds: [undo.balanceId, ...restored.revertedIds], skippedIds: restored.skippedIds };
    }

    private async restore(ids: string[], changeId: string): Promise<BalanceUndoResult> {
        const revertedIds: string[] = await this.balances.restore(ids, changeId);
        const restored: Set<string> = new Set(revertedIds);
        return { revertedIds, skippedIds: ids.filter((id: string): boolean => !restored.has(id)) };
    }
}
