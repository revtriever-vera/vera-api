import { helpEntry } from './help-entry';
import { HelpEntry } from './help.types';

export const NET_WORTH_SCREEN: { readonly path: string; readonly pt: string; readonly en: string } = {
    path: '/net-worth',
    pt: 'Patrimônio',
    en: 'Net worth'
};

export const NET_WORTH_HELP_ENTRIES: readonly HelpEntry[] = [
    helpEntry({
        id: 'net-worth',
        pt: {
            title: 'Patrimônio',
            body: 'Mostra o patrimônio líquido: o que você tem (investimentos e os bens que você informa) menos o que você deve. Informe FGTS, imóvel, carro, previdência e outros bens, e as dívidas: financiamento, empréstimo e cartão parcelado. Basta o tipo e o valor; cada valor aparece com a data e avisa quando está desatualizado.',
            steps: [
                'Abra Patrimônio no menu.',
                'Escolha Adicionar e o tipo.',
                'Digite o valor; para atualizar depois, use Atualizar na linha.'
            ]
        },
        en: {
            title: 'Net worth',
            body: 'Shows your net worth: what you have (investments and the assets you inform) minus what you owe. Inform FGTS, real estate, car, pension and other assets, and the debts: mortgage, loans and card installments. The type and the value are enough; each value shows its date and warns when it is out of date.',
            steps: ['Open Net worth in the menu.', 'Choose Add and the type.', 'Type the value; to update it later, use Update on the row.']
        },
        screen: NET_WORTH_SCREEN,
        keywords: [
            'patrimônio',
            'patrimônio líquido',
            'net worth',
            'fgts',
            'imóvel',
            'apartamento',
            'casa',
            'carro',
            'veículo',
            'previdência',
            'pgbl',
            'vgbl',
            'dívida',
            'dívidas',
            'financiamento',
            'empréstimo',
            'cartão parcelado',
            'real estate',
            'car',
            'pension',
            'debt',
            'mortgage',
            'loan'
        ],
        synonyms: [
            'quanto tenho',
            'quanto devo',
            'informar fgts',
            'cadastrar imóvel',
            'cadastrar carro',
            'adicionar imóvel',
            'informar dívida',
            'bens e dívidas',
            'how much do i have',
            'how much do i owe',
            'add mortgage',
            'add my car',
            'add my house',
            'add a debt',
            'assets and debts'
        ]
    })
];
