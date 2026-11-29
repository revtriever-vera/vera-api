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
            body: 'Mostra o patrimônio líquido: "Você tem" soma os investimentos e os bens informados (FGTS, imóvel, carro, previdência, outros bens); "Você deve" soma as dívidas (financiamentos, empréstimo, cartão parcelado). Cada linha mostra o valor e a data em que foi informado; valor velho aparece como "atualizado há N meses". Fica no primeiro item do menu.'
        },
        en: {
            title: 'Net worth',
            body: 'Shows your net worth: "You have" adds the investments and the informed assets (FGTS, real estate, car, pension, other assets); "You owe" adds the debts (mortgages, loans, card installments). Each row shows the value and the date it was informed; an old value shows as "updated N months ago". It is the first item in the menu.'
        },
        screen: NET_WORTH_SCREEN,
        keywords: ['patrimônio', 'patrimônio líquido', 'net worth', 'você tem', 'você deve', 'bens', 'dívidas', 'assets', 'debts'],
        synonyms: ['quanto tenho', 'quanto devo', 'how much do i have', 'how much do i owe', 'bens e dívidas', 'assets and debts']
    }),
    helpEntry({
        id: 'net-worth-items',
        pt: {
            title: 'Informar bens e dívidas',
            body: 'Em Patrimônio, informe FGTS, imóvel, carro, previdência, outros bens e as dívidas: financiamento, empréstimo e cartão parcelado. Basta o tipo e o valor; em Mais opções ficam o nome, a data e de quem é. No menu da linha: Atualizar valor, Editar, Não tenho mais (com a data; Voltar a somar desfaz) e Excluir, que apaga o histórico.',
            steps: [
                'Abra Patrimônio e escolha Adicionar.',
                'Escolha o tipo e digite o valor.',
                'Para um valor novo, use Atualizar valor no menu da linha.'
            ]
        },
        en: {
            title: 'Add assets and debts',
            body: 'In Net worth, inform FGTS, real estate, car, pension, other assets and the debts: mortgage, loans and card installments. The type and the value are enough; More options holds the name, the date and whose it is. In the row menu: Update value, Edit, I no longer have it (with the date; Count it again undoes it) and Delete, which erases the history.',
            steps: [
                'Open Net worth and choose Add.',
                'Pick the type and type the value.',
                'For a new value, use Update value in the row menu.'
            ]
        },
        screen: NET_WORTH_SCREEN,
        minRole: 'editor',
        keywords: [
            'fgts',
            'imóvel',
            'apartamento',
            'casa',
            'carro',
            'veículo',
            'previdência',
            'pgbl',
            'vgbl',
            'financiamento',
            'empréstimo',
            'cartão parcelado',
            'informar',
            'real estate',
            'car',
            'pension',
            'mortgage',
            'loan'
        ],
        synonyms: [
            'informar fgts',
            'cadastrar imóvel',
            'cadastrar carro',
            'adicionar imóvel',
            'informar dívida',
            'atualizar valor',
            'não tenho mais',
            'vendi o carro',
            'excluir item',
            'add mortgage',
            'add my car',
            'add my house',
            'add a debt',
            'update value'
        ]
    })
];
