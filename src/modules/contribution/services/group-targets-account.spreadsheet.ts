import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { XlsxCell, XlsxColumn } from '../../../shared/spreadsheet/xlsx';
import { AccountSpreadsheetExporterPort, SpreadsheetSheet } from '../../identity/services/account-spreadsheet-exporter.port';
import { InvestmentGroup } from '../../portfolio/services/holding-groups.service';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GROUP_TARGET_TOTAL_BPS, GroupTargetItem, GroupTargetsState } from '../domain/group-targets.types';

interface Labels {
    readonly sheet: string;
    readonly groupHeader: string;
    readonly targetHeader: string;
    readonly groups: Readonly<Record<InvestmentGroup, string>>;
}

const LABELS: Readonly<Record<AppLocale, Labels>> = {
    'pt-BR': {
        sheet: 'Divisão por grupo',
        groupHeader: 'Grupo',
        targetHeader: 'Meta',
        groups: {
            fixed_income: 'Renda fixa',
            stocks: 'Ações',
            real_estate_funds: 'Fundos imobiliários',
            international: 'Exterior',
            crypto: 'Cripto'
        }
    },
    en: {
        sheet: 'Group split',
        groupHeader: 'Group',
        targetHeader: 'Target',
        groups: {
            fixed_income: 'Fixed income',
            stocks: 'Stocks',
            real_estate_funds: 'Real estate funds',
            international: 'International',
            crypto: 'Crypto'
        }
    }
};

const PERCENT_FORMAT: string = '0.00%';

function columnsOf(labels: Labels): XlsxColumn[] {
    return [
        { header: labels.groupHeader, width: 24, type: 'text' },
        { header: labels.targetHeader, width: 16, type: 'number' }
    ];
}

function rowOf(item: GroupTargetItem, labels: Labels): XlsxCell[] {
    return [labels.groups[item.group], { value: item.targetBps / GROUP_TARGET_TOTAL_BPS, numFmt: PERCENT_FORMAT }];
}

@Injectable()
export class GroupTargetsAccountSpreadsheet extends AccountSpreadsheetExporterPort {
    public readonly name: string = 'portfolio-group-targets';

    public constructor(
        private readonly targets: GroupTargetsDomain,
        private readonly context: AppContext
    ) {
        super();
    }

    public async sheets(): Promise<readonly SpreadsheetSheet[]> {
        const current: GroupTargetsState | null = await this.targets.findCurrent();
        if (current === null) {
            return [];
        }
        const labels: Labels = LABELS[this.context.get().locale];
        return [
            {
                file: 'metas',
                name: labels.sheet,
                columns: columnsOf(labels),
                rows: current.targets.map((item: GroupTargetItem): XlsxCell[] => rowOf(item, labels))
            }
        ];
    }
}
