import { Injectable } from '@nestjs/common';
import { HolderFilter } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { NetWorthItemValuesRepository } from '../repositories/net-worth-item-values.repository';
import { NetWorthItemsRepository } from '../repositories/net-worth-items.repository';
import { byKindOrder } from './net-worth-rules';
import {
    NetWorthItem,
    NetWorthItemChanges,
    NetWorthItemRow,
    NetWorthItemValueRow,
    NetWorthKind,
    NetWorthValue,
    NewNetWorthItemData
} from './net-worth.types';

function dateStringOf(value: Date): string {
    return DateUtil.onlyLocalDateString(new Date(value));
}

function toValue(row: NetWorthItemValueRow): NetWorthValue {
    return { valueDate: dateStringOf(row.valueDate), valueMinor: Number(row.valueMinor), installmentsLeft: row.installmentsLeft };
}

function toItem(row: NetWorthItemRow, values: readonly NetWorthItemValueRow[]): NetWorthItem {
    return {
        id: row.id,
        kind: row.kind as NetWorthKind,
        name: row.name,
        holderUserId: row.holderUserId,
        endedOn: row.endedOn === null ? null : dateStringOf(row.endedOn),
        installmentMinor: row.installmentMinor === null ? null : Number(row.installmentMinor),
        recurringSeriesId: row.recurringSeriesId,
        values: values.map(toValue),
        createdAt: new Date(row.createdAt)
    };
}

function groupByItem(rows: readonly NetWorthItemValueRow[]): Map<string, NetWorthItemValueRow[]> {
    const grouped: Map<string, NetWorthItemValueRow[]> = new Map();
    for (const row of rows) {
        const list: NetWorthItemValueRow[] = grouped.get(row.itemId) ?? [];
        list.push(row);
        grouped.set(row.itemId, list);
    }
    return grouped;
}

@Injectable()
export class NetWorthItemDomain {
    public constructor(
        private readonly items: NetWorthItemsRepository,
        private readonly values: NetWorthItemValuesRepository
    ) {}

    public async lockWrites(): Promise<void> {
        await this.items.lockWrites();
    }

    public async countActive(): Promise<number> {
        return this.items.countActive();
    }

    public async hasAny(): Promise<boolean> {
        return this.items.hasAny();
    }

    public async list(filter: HolderFilter): Promise<NetWorthItem[]> {
        const rows: NetWorthItemRow[] = await this.items.listByHolder(filter);
        const values: Map<string, NetWorthItemValueRow[]> = groupByItem(
            await this.values.listByItems(rows.map((row: NetWorthItemRow): string => row.id))
        );
        return rows.map((row: NetWorthItemRow): NetWorthItem => toItem(row, values.get(row.id) ?? [])).sort(byKindOrder);
    }

    public async findById(id: string): Promise<NetWorthItem | null> {
        const row: NetWorthItemRow | null = await this.items.findById(id);
        return row === null ? null : toItem(row, await this.values.listByItems([id]));
    }

    public async create(data: NewNetWorthItemData): Promise<NetWorthItem> {
        const row: NetWorthItemRow = await this.items.insert({
            kind: data.kind,
            name: data.name,
            holderUserId: data.holderUserId,
            installmentMinor: data.installmentMinor
        });
        return toItem(row, [await this.values.replaceOn(row.id, data.value)]);
    }

    public async informValue(id: string, value: NetWorthValue): Promise<NetWorthItem | null> {
        await this.values.replaceOn(id, value);
        return this.findById(id);
    }

    public async update(id: string, changes: NetWorthItemChanges): Promise<NetWorthItem | null> {
        const row: NetWorthItemRow | null = await this.items.patch(id, {
            name: changes.name,
            holderUserId: changes.holderUserId,
            endedOn: changes.endedOn,
            installmentMinor: changes.installmentMinor,
            recurringSeriesId: changes.recurringSeriesId
        });
        return row === null ? null : this.findById(id);
    }

    public async remove(id: string): Promise<boolean> {
        const row: NetWorthItemRow | null = await this.items.softDelete(id);
        if (row === null) {
            return false;
        }
        await this.values.softDeleteByItem(id);
        return true;
    }

    public async releaseHolder(userId: string): Promise<number> {
        const rows: NetWorthItemRow[] = await this.items.listOfHolder(userId);
        for (const row of rows) {
            await this.items.patch(row.id, { holderUserId: null });
        }
        return rows.length;
    }
}
