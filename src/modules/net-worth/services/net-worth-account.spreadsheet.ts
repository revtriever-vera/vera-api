import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { spreadsheetSafeText } from '../../../shared/spreadsheet/spreadsheet-safe-text';
import { currencyFormatOf, XlsxCell, XlsxColumn } from '../../../shared/spreadsheet/xlsx';
import { AccountSpreadsheetExporterPort, SpreadsheetSheet } from '../../identity/services/account-spreadsheet-exporter.port';
import { DirectoryMember, MemberDirectoryService } from '../../identity/services/member-directory.service';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { latestValueOf, sideOf } from '../domain/net-worth-rules';
import { NET_WORTH_SPREADSHEET_LABELS, NetWorthSpreadsheetLabels } from '../domain/net-worth-spreadsheet-labels';
import { NET_WORTH_ITEM_CURRENCY, NetWorthItem, NetWorthValue } from '../domain/net-worth.types';

export const NET_WORTH_SPREADSHEET_FILE: string = 'patrimonio';

const MONEY_FORMAT: string = currencyFormatOf(NET_WORTH_ITEM_CURRENCY);
const MINOR_PER_UNIT: number = 100;

function column(header: string, width: number, type: XlsxColumn['type'] = 'text'): XlsxColumn {
    return { header, type, width };
}

function moneyOf(minor: number): XlsxCell {
    return { value: minor / MINOR_PER_UNIT, numFmt: MONEY_FORMAT };
}

function dateOf(date: string | null): XlsxCell {
    return date === null ? null : new Date(`${date}T00:00:00Z`);
}

function nameOf(item: NetWorthItem, labels: NetWorthSpreadsheetLabels): string {
    return spreadsheetSafeText(item.name ?? labels.kinds[item.kind] ?? item.kind);
}

@Injectable()
export class NetWorthAccountSpreadsheet extends AccountSpreadsheetExporterPort {
    public readonly name: string = 'net-worth';

    public constructor(
        private readonly items: NetWorthItemDomain,
        private readonly members: MemberDirectoryService,
        private readonly context: AppContext
    ) {
        super();
    }

    public async sheets(): Promise<readonly SpreadsheetSheet[]> {
        const labels: NetWorthSpreadsheetLabels = NET_WORTH_SPREADSHEET_LABELS[this.context.get().locale];
        const items: NetWorthItem[] = await this.items.list(ANY_HOLDER);
        const holders: Map<string, string> = new Map(
            (await this.members.list()).map((member: DirectoryMember): [string, string] => [member.userId, member.name])
        );
        return [this.itemsSheet(items, holders, labels), this.valuesSheet(items, labels)];
    }

    private itemsSheet(
        items: readonly NetWorthItem[],
        holders: ReadonlyMap<string, string>,
        labels: NetWorthSpreadsheetLabels
    ): SpreadsheetSheet {
        return {
            file: NET_WORTH_SPREADSHEET_FILE,
            name: labels.items.sheet,
            columns: [
                column(labels.items.name, 30),
                column(labels.items.kind, 24),
                column(labels.items.side, 10),
                column(labels.items.value, 18, 'number'),
                column(labels.items.date, 14, 'date'),
                column(labels.items.endedOn, 14, 'date'),
                column(labels.items.holder, 24)
            ],
            rows: items.map((item: NetWorthItem): XlsxCell[] => this.itemRow(item, holders, labels))
        };
    }

    private itemRow(item: NetWorthItem, holders: ReadonlyMap<string, string>, labels: NetWorthSpreadsheetLabels): XlsxCell[] {
        const latest: NetWorthValue | null = latestValueOf(item);
        const holder: string = item.holderUserId === null ? labels.wholeAccount : (holders.get(item.holderUserId) ?? '');
        return [
            nameOf(item, labels),
            labels.kinds[item.kind] ?? item.kind,
            labels.sides[sideOf(item.kind)] ?? sideOf(item.kind),
            moneyOf(latest?.valueMinor ?? 0),
            dateOf(latest?.valueDate ?? null),
            dateOf(item.endedOn),
            spreadsheetSafeText(holder)
        ];
    }

    private valuesSheet(items: readonly NetWorthItem[], labels: NetWorthSpreadsheetLabels): SpreadsheetSheet {
        return {
            file: NET_WORTH_SPREADSHEET_FILE,
            name: labels.values.sheet,
            columns: [column(labels.values.item, 30), column(labels.values.date, 14, 'date'), column(labels.values.value, 18, 'number')],
            rows: items.flatMap((item: NetWorthItem): XlsxCell[][] =>
                item.values.map((value: NetWorthValue): XlsxCell[] => [
                    nameOf(item, labels),
                    dateOf(value.valueDate),
                    moneyOf(value.valueMinor)
                ])
            )
        };
    }
}
