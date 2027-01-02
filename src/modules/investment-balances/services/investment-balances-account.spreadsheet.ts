import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { AppLocale } from '../../../shared/i18n/locale';
import { spreadsheetSafeText } from '../../../shared/spreadsheet/spreadsheet-safe-text';
import { currencyFormatOf, XlsxCell, XlsxColumn } from '../../../shared/spreadsheet/xlsx';
import { currencyExponent } from '../../../shared/utils/decimal.util';
import { AccountSpreadsheetExporterPort, SpreadsheetSheet } from '../../identity/services/account-spreadsheet-exporter.port';
import { InvestmentBalancesDomain } from '../domain/investment-balances.domain';
import { BalanceGroup, BalanceSource } from '../domain/investment-balances.types';
import { InvestmentBalance } from '../validation/investment-balances.schemas';

interface Labels {
    readonly sheet: string;
    readonly headers: readonly string[];
    readonly groups: Record<BalanceGroup, string>;
    readonly sources: Record<BalanceSource, string>;
    readonly yes: string;
    readonly no: string;
}

const LABELS: Record<AppLocale, Labels> = {
    'pt-BR': {
        sheet: 'Saldos informados',
        headers: ['Nome', 'Grupo', 'Banco', 'Produto', 'Saldo', 'Data', 'Origem', 'Em dúvida', 'Total do grupo'],
        groups: {
            fixed_income: 'Renda fixa',
            stocks: 'Ações',
            real_estate_funds: 'Fundos imobiliários',
            international: 'Exterior',
            crypto: 'Cripto'
        },
        sources: { manual: 'Manual', contribution: 'Aporte', text: 'Texto', image: 'Imagem' },
        yes: 'Sim',
        no: 'Não'
    },
    en: {
        sheet: 'Reported balances',
        headers: ['Name', 'Group', 'Bank', 'Product', 'Balance', 'Date', 'Source', 'Uncertain', 'Group total'],
        groups: {
            fixed_income: 'Fixed income',
            stocks: 'Stocks',
            real_estate_funds: 'Real estate funds',
            international: 'International',
            crypto: 'Crypto'
        },
        sources: { manual: 'Manual', contribution: 'Contribution', text: 'Text', image: 'Image' },
        yes: 'Yes',
        no: 'No'
    }
};

const MINOR_PER_UNIT: number = 10 ** currencyExponent('BRL');

function columnOf(header: string, index: number): XlsxColumn {
    if (index === 4) {
        return { header, width: 22, type: 'number', numFmt: currencyFormatOf('BRL') };
    }
    return { header, width: 23, type: index === 5 ? 'date' : 'text' };
}

function rowOf(balance: InvestmentBalance, labels: Labels): XlsxCell[] {
    return [
        spreadsheetSafeText(balance.name ?? ''),
        labels.groups[balance.group],
        spreadsheetSafeText(balance.bank ?? ''),
        spreadsheetSafeText(balance.product ?? ''),
        balance.valueMinor / MINOR_PER_UNIT,
        new Date(`${balance.valueDate}T00:00:00Z`),
        labels.sources[balance.source],
        balance.uncertain ? labels.yes : labels.no,
        balance.isGroupTotal ? labels.yes : labels.no
    ];
}

@Injectable()
export class InvestmentBalancesAccountSpreadsheet extends AccountSpreadsheetExporterPort {
    public readonly name: string = 'portfolio-balances';

    public constructor(
        private readonly balances: InvestmentBalancesDomain,
        private readonly context: AppContext
    ) {
        super();
    }

    public async sheets(): Promise<readonly SpreadsheetSheet[]> {
        const labels: Labels = LABELS[this.context.get().locale];
        const balances: InvestmentBalance[] = await this.balances.list();
        if (balances.length === 0) {
            return [];
        }
        return [
            {
                file: 'carteira',
                name: labels.sheet,
                columns: labels.headers.map((header: string, index: number): XlsxColumn => columnOf(header, index)),
                rows: balances.map((balance: InvestmentBalance): XlsxCell[] => rowOf(balance, labels))
            }
        ];
    }
}
