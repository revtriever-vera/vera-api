import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { sideOf } from '../domain/net-worth-rules';
import { NET_WORTH_ITEM_CURRENCY, NetWorthItem, NetWorthValue } from '../domain/net-worth.types';

export const NET_WORTH_EXPORT_AREA: string = 'net-worth';

export interface NetWorthItemExport {
    readonly id: string;
    readonly kind: string;
    readonly side: string;
    readonly name: string | null;
    readonly holderUserId: string | null;
    readonly endedOn: string | null;
    readonly installmentMinor: number | null;
    readonly recurringSeriesId: string | null;
    readonly createdAt: string;
}

export interface NetWorthValueExport {
    readonly itemId: string;
    readonly valueDate: string;
    readonly valueMinor: number;
    readonly installmentsLeft: number | null;
    readonly currency: string;
}

export interface NetWorthExport {
    readonly items: NetWorthItemExport[];
    readonly values: NetWorthValueExport[];
}

@Injectable()
export class NetWorthAccountExporter extends AccountDataExporterPort {
    public readonly area: string = NET_WORTH_EXPORT_AREA;

    public constructor(private readonly items: NetWorthItemDomain) {
        super();
    }

    public async exportAll(): Promise<NetWorthExport> {
        const items: NetWorthItem[] = await this.items.list(ANY_HOLDER);
        return {
            items: items.map((item: NetWorthItem): NetWorthItemExport => this.itemOf(item)),
            values: items.flatMap((item: NetWorthItem): NetWorthValueExport[] =>
                item.values.map((value: NetWorthValue): NetWorthValueExport => ({
                    itemId: item.id,
                    valueDate: value.valueDate,
                    valueMinor: value.valueMinor,
                    installmentsLeft: value.installmentsLeft,
                    currency: NET_WORTH_ITEM_CURRENCY
                }))
            )
        };
    }

    private itemOf(item: NetWorthItem): NetWorthItemExport {
        return {
            id: item.id,
            kind: item.kind,
            side: sideOf(item.kind),
            name: item.name,
            holderUserId: item.holderUserId,
            endedOn: item.endedOn,
            installmentMinor: item.installmentMinor,
            recurringSeriesId: item.recurringSeriesId,
            createdAt: item.createdAt.toISOString()
        };
    }
}
