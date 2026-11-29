import { AppLocale } from '../../../shared/i18n/locale';

export interface NetWorthSpreadsheetLabels {
    readonly items: {
        readonly sheet: string;
        readonly name: string;
        readonly kind: string;
        readonly side: string;
        readonly value: string;
        readonly date: string;
        readonly endedOn: string;
        readonly holder: string;
    };
    readonly values: { readonly sheet: string; readonly item: string; readonly date: string; readonly value: string };
    readonly wholeAccount: string;
    readonly kinds: Readonly<Record<string, string>>;
    readonly sides: Readonly<Record<string, string>>;
}

export const NET_WORTH_SPREADSHEET_LABELS: Readonly<Record<AppLocale, NetWorthSpreadsheetLabels>> = {
    'pt-BR': {
        items: {
            sheet: 'Patrimônio',
            name: 'Item',
            kind: 'Tipo',
            side: 'Lado',
            value: 'Último valor',
            date: 'Informado em',
            endedOn: 'Encerrado em',
            holder: 'Titular'
        },
        values: { sheet: 'Patrimônio · valores', item: 'Item', date: 'Data', value: 'Valor' },
        wholeAccount: 'Conta toda',
        kinds: {
            fgts: 'FGTS',
            pension_pgbl: 'Previdência PGBL',
            pension_vgbl: 'Previdência VGBL',
            real_estate: 'Imóvel',
            vehicle: 'Carro',
            other_asset: 'Outro bem',
            mortgage: 'Financiamento do imóvel',
            vehicle_loan: 'Financiamento do carro',
            personal_loan: 'Empréstimo',
            card_installments: 'Cartão parcelado',
            other_debt: 'Outra dívida'
        },
        sides: { asset: 'Bem', debt: 'Dívida' }
    },
    en: {
        items: {
            sheet: 'Net worth',
            name: 'Item',
            kind: 'Type',
            side: 'Side',
            value: 'Latest value',
            date: 'Informed on',
            endedOn: 'Ended on',
            holder: 'Holder'
        },
        values: { sheet: 'Net worth · values', item: 'Item', date: 'Date', value: 'Value' },
        wholeAccount: 'Whole account',
        kinds: {
            fgts: 'FGTS',
            pension_pgbl: 'Pension PGBL',
            pension_vgbl: 'Pension VGBL',
            real_estate: 'Real estate',
            vehicle: 'Car',
            other_asset: 'Other asset',
            mortgage: 'Mortgage',
            vehicle_loan: 'Car loan',
            personal_loan: 'Loan',
            card_installments: 'Card installments',
            other_debt: 'Other debt'
        },
        sides: { asset: 'Asset', debt: 'Debt' }
    }
};
