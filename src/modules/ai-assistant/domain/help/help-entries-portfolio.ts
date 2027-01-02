import { NET_WORTH_SCREEN } from './help-entries-net-worth';
import { helpEntry } from './help-entry';
import { HelpEntry } from './help.types';

const IMPORT_DETAILS_PT: string =
    'Até 10 MB. Você confere as linhas e o efeito na carteira antes de gravar. Na Avenue, tudo entra em dólar, com o valor em real pelo PTAX do dia; opções e renda fixa ficam de fora. Importe os meses em ordem. Proventos não mudam a posição.';
const IMPORT_DETAILS_EN: string =
    'Up to 10 MB. You check the lines and the effect on the portfolio before saving. For Avenue, everything comes in dollars with the value in reais at the day PTAX rate; options and fixed income are left out. Import the months in order. Income does not change the position.';

const IMPORT_TEXTS: HelpEntry['texts'] = {
    'pt-BR': {
        title: 'Importar operações',
        body:
            'Envie o relatório da B3 (.xlsx ou CSV), o CSV de cripto da Binance, Mercado Bitcoin ou Coinbase, ou, lidos por modelo de linguagem com sua confirmação, nota de corretagem em PDF, print da corretora ou extrato mensal da Avenue em PDF. ' +
            IMPORT_DETAILS_PT,
        steps: ['Abra Meus ativos.', 'Escolha Importar operações.', 'Envie o relatório, confira as linhas e confirme.']
    },
    en: {
        title: 'Import trades',
        body:
            'Send the B3 report (.xlsx or CSV), the crypto CSV from Binance, Mercado Bitcoin or Coinbase, or, read by a language model with your confirmation, a brokerage note as PDF, a broker screenshot or the monthly Avenue statement as PDF. ' +
            IMPORT_DETAILS_EN,
        steps: ['Open My assets.', 'Choose Import trades.', 'Send the report, check the lines and confirm.']
    }
};

export const UNIFIED_IMPORT_TEXTS: HelpEntry['texts'] = {
    'pt-BR': {
        title: IMPORT_TEXTS['pt-BR'].title,
        body:
            'Envie o relatório da B3 (.xlsx ou CSV) ou o CSV de cripto da Binance, Mercado Bitcoin ou Coinbase. Com a permissão da conta, a Vera usa um modelo de linguagem para ler notas de corretagem em PDF, prints da corretora e extratos mensais da Avenue em PDF. ' +
            IMPORT_DETAILS_PT,
        steps: ['Abra Meus ativos.', 'Escolha Importar operações.', 'Envie o arquivo e confira as linhas antes de gravar as operações.']
    },
    en: {
        title: IMPORT_TEXTS.en.title,
        body:
            'Send the B3 report (.xlsx or CSV) or the crypto CSV from Binance, Mercado Bitcoin or Coinbase. With the account’s permission, Vera uses a language model to read brokerage notes in PDF, broker screenshots and monthly Avenue statements in PDF. ' +
            IMPORT_DETAILS_EN,
        steps: ['Open My assets.', 'Choose Import trades.', 'Upload the file and review the rows before saving the trades.']
    }
};

export const PORTFOLIO_HELP_ENTRIES: readonly HelpEntry[] = [
    helpEntry({
        id: 'portfolio-overview',
        pt: {
            title: 'Sua carteira × meta',
            body: 'Na Visão geral de Patrimônio, o bloco Sua carteira × meta mostra o total investido, a exposição ao dólar e, por classe, quanto você tem hoje, a meta e a distância até ela, com destaque para a classe mais longe da meta. Dali saem Aportar e Ajustar metas. Com duas pessoas ou mais na conta, dá para filtrar por titular.'
        },
        en: {
            title: 'Your portfolio × target',
            body: 'On the Net worth Overview, the Your portfolio × target block shows the total invested, the dollar exposure and, per class, what you hold today, the target and the distance to it, highlighting the class furthest from the target. Invest and Adjust targets start there. With two or more people on the account, you can filter by holder.'
        },
        screen: NET_WORTH_SCREEN,
        keywords: [
            'carteira',
            'portfolio',
            'carteira × meta',
            'portfolio × target',
            'total investido',
            'total invested',
            'distribuição',
            'alocação',
            'allocation',
            'distância da meta'
        ],
        synonyms: [
            'quanto tenho investido',
            'how much have i invested',
            'resumo da carteira',
            'classes de ativo',
            'asset classes',
            'fora da meta',
            'off target',
            'exposição ao dólar'
        ]
    }),
    helpEntry({
        id: 'portfolio-evolution',
        pt: {
            title: 'Evolução do patrimônio',
            body: 'No bloco Evolução da Visão geral de Patrimônio: o patrimônio líquido mês a mês, com os meses em que um item entrou ou saiu, e, com carteira, barras empilhadas por classe de investimento. O histórico vem das suas operações. Com menos de 3 meses de histórico, as barras simulam as últimas 12 semanas com os ativos e as quantidades de hoje; não é o que você tinha. Meses com preço estimado aparecem marcados.',
            steps: [
                'Abra Patrimônio › Visão geral.',
                'Desça até Evolução e escolha o período.',
                'Passe o mouse ou use as setas para ver cada mês.'
            ]
        },
        en: {
            title: 'Net worth over time',
            body: 'In the Over time block of the Net worth Overview: your net worth month by month, marking the months an item came in or left, and, with a portfolio, stacked bars by investment class. The history comes from your trades. With less than 3 months of history, the bars simulate the last 12 weeks with the assets and quantities you hold today; it is not what you had. Months with an estimated price are marked.',
            steps: [
                'Open Net worth › Overview.',
                'Scroll to Over time and pick the period.',
                'Hover or use the arrow keys to see each month.'
            ]
        },
        screen: NET_WORTH_SCREEN,
        keywords: [
            'evolução',
            'evolution',
            'over time',
            'histórico',
            'history',
            'mês a mês',
            'por classe',
            'by class',
            'valorização',
            'appreciation'
        ],
        synonyms: [
            'quanto cresceu',
            'how much did it grow',
            'patrimônio no tempo',
            'gráfico do patrimônio',
            'net worth chart',
            'simulação semanal',
            'weekly simulation'
        ]
    }),
    helpEntry({
        id: 'portfolio-assets',
        pt: {
            title: 'Meus ativos',
            body: 'Lista os ativos da carteira por classe. A renda variável tem só a quantidade; a renda fixa tem aplicação, taxa, datas e liquidez (diária, no vencimento ou não sei), e é valorizada todo dia. Só a de liquidez diária conta na reserva de emergência. O cadastro é manual. O mesmo ativo não entra duas vezes para o mesmo titular.',
            steps: ['Abra Meus ativos.', 'Escolha Adicionar ativo.', 'Informe o ativo e a quantidade ou o valor aplicado.']
        },
        en: {
            title: 'My assets',
            body: 'Lists the portfolio assets by class. Variable income takes only a quantity; fixed income takes the amount invested, the rate, the dates and the liquidity (daily, at maturity or not sure), and is revalued every day. Only daily liquidity counts toward the emergency fund. Entry is manual. The same asset cannot be added twice for the same holder.',
            steps: ['Open My assets.', 'Choose Add asset.', 'Enter the asset and the quantity or the amount invested.']
        },
        screen: { path: '/portfolio/assets', pt: 'Meus ativos', en: 'My assets' },
        minRole: 'editor',
        keywords: [
            'ativos',
            'assets',
            'adicionar ativo',
            'add asset',
            'cadastrar ativo',
            'ações',
            'stocks',
            'fiis',
            'etf',
            'quantidade',
            'posição'
        ],
        synonyms: [
            'registrar investimento',
            'cadastrar investimento',
            'add investment',
            'incluir ativo',
            'excluir ativo',
            'titular',
            'holder'
        ]
    }),
    helpEntry({
        id: 'portfolio-targets',
        pt: {
            title: 'Ajustar metas da carteira',
            body: 'Define quanto da carteira você quer em cada classe. Fica no botão Ajustar metas do bloco Sua carteira × meta, na Visão geral de Patrimônio; sem meta, o botão é Definir a meta da carteira. As metas precisam somar 100%, e Restaurar meta moderada volta à sugestão inicial. O bloco recalcula a distância até a meta quando você salva.',
            steps: [
                'Abra Patrimônio › Visão geral.',
                'Em Sua carteira × meta, escolha Ajustar metas.',
                'Ajuste o percentual de cada classe e escolha Salvar metas.'
            ]
        },
        en: {
            title: 'Adjust portfolio targets',
            body: 'Sets how much of the portfolio you want in each class. It is the Adjust targets button of the Your portfolio × target block, on the Net worth Overview; with no target yet, the button is Set the portfolio target. Targets must add up to 100%, and Restore moderate targets goes back to the initial suggestion. The block recalculates the distance to the target when you save.',
            steps: [
                'Open Net worth › Overview.',
                'In Your portfolio × target, choose Adjust targets.',
                'Adjust each class percentage and choose Save targets.'
            ]
        },
        screen: NET_WORTH_SCREEN,
        minRole: 'editor',
        keywords: [
            'ajustar metas',
            'adjust targets',
            'meta da carteira',
            'portfolio target',
            'carteira-alvo',
            'target portfolio',
            'meta por classe',
            'percentual',
            'rebalancear'
        ],
        synonyms: ['definir meta', 'mudar meta', 'change target', 'quanto quero em cada classe', 'carteira ideal', 'alocação ideal']
    }),
    helpEntry({
        id: 'portfolio-contribution',
        pt: {
            title: 'Aportar',
            body: 'Você diz quanto vai investir e a Vera mostra quanto vai para cada classe: as que estão abaixo da meta recebem a diferença, e a que já passou não recebe. Você escolhe a classe, o ativo e a data, e Registrar aporte grava a compra na carteira. Fica no botão Aportar do bloco Sua carteira × meta, na Visão geral de Patrimônio. Precisa de ativos e de metas definidas.',
            steps: [
                'Abra Patrimônio › Visão geral.',
                'Em Sua carteira × meta, escolha Aportar e informe o valor.',
                'Escolha a classe e o ativo, confira e registre o aporte.'
            ]
        },
        en: {
            title: 'Invest',
            body: 'You enter how much you will invest and Vera shows how much goes to each class: the ones below target receive the difference, and one already above it receives nothing. You pick the class, the asset and the date, and Record contribution saves the purchase in the portfolio. It is the Invest button of the Your portfolio × target block, on the Net worth Overview. It needs assets and targets set up.',
            steps: [
                'Open Net worth › Overview.',
                'In Your portfolio × target, choose Invest and enter the amount.',
                'Pick the class and the asset, check and record it.'
            ]
        },
        screen: NET_WORTH_SCREEN,
        minRole: 'editor',
        keywords: ['aportar', 'aporte', 'contribute', 'contribution', 'invest', 'investir', 'onde aportar', 'where to contribute'],
        synonyms: [
            'quanto investir em cada classe',
            'dividir o aporte',
            'split contribution',
            'onde colocar o dinheiro',
            'where to put money',
            'registrar aporte',
            'record contribution'
        ]
    }),
    helpEntry({
        id: 'portfolio-goals',
        pt: {
            title: 'Objetivos',
            body: 'Escolha o tipo (reserva de emergência, viagem, carro, casa ou outro), diga quanto e até quando. A Vera calcula quanto falta e quanto guardar por mês, sem contar rendimento futuro. Na reserva, o prazo é opcional, há um atalho de 6 meses dos seus gastos e só conta renda fixa com liquidez diária (Tesouro Selic ou título marcado como diária): a Vera escolhe sozinha, e Ajustar muda as partes. Nos outros, escolher de onde vem o dinheiro é opcional.',
            steps: ['Abra Objetivos.', 'Escolha Novo objetivo.', 'Escolha o tipo e diga quanto e até quando.']
        },
        en: {
            title: 'Goals',
            body: 'Pick the type (emergency fund, trip, car, home or other), then say how much and by when. Vera calculates what is missing and how much to save each month, without counting future returns. For the emergency fund the date is optional, there is a shortcut for 6 months of your spending, and only fixed income with daily liquidity counts (Tesouro Selic or a title marked daily): Vera picks it for you, and Adjust changes the shares. For other goals, choosing where the money comes from is optional.',
            steps: ['Open Goals.', 'Choose New goal.', 'Pick the type and say how much and by when.']
        },
        screen: { path: '/portfolio/goals', pt: 'Objetivos', en: 'Goals' },
        minRole: 'editor',
        keywords: [
            'objetivos',
            'goals',
            'objetivo',
            'goal',
            'reserva de emergência',
            'emergency fund',
            'reserva',
            'quanto guardar',
            'liquidez diária',
            'daily liquidity',
            'carro',
            'car'
        ],
        synonyms: ['criar objetivo', 'create goal', 'meta de patrimônio', 'sonho', 'quanto falta', 'how much is missing', 'guardar por mês']
    }),
    helpEntry({
        id: 'fixed-income-maturities',
        pt: {
            title: 'Renda fixa e vencimentos',
            body: 'Na aba Renda fixa de Meus ativos, a Vera mostra a taxa real e o poder de compra de cada título, a cobertura do FGC por emissor e os próximos vencimentos, com o valor bruto estimado na data. Quando um título vence, o botão Realocar abre o Aportar com o valor que volta.',
            steps: ['Abra Meus ativos.', 'Escolha a aba Renda fixa.', 'Veja Próximos vencimentos e use Realocar.']
        },
        en: {
            title: 'Fixed income and maturities',
            body: 'On the Fixed income tab of My assets, Vera shows each bond real rate and purchasing power, FGC coverage by issuer and the upcoming maturities, with the estimated gross value on the date. When a bond matures, the Reallocate button opens Invest with the amount that comes back.',
            steps: ['Open My assets.', 'Choose the Fixed income tab.', 'See Upcoming maturities and use Reallocate.']
        },
        screen: { path: '/portfolio/assets', pt: 'Meus ativos', en: 'My assets' },
        keywords: [
            'renda fixa',
            'fixed income',
            'vencimentos',
            'maturities',
            'vencimento',
            'maturity',
            'fgc',
            'cdb',
            'lci',
            'lca',
            'tesouro'
        ],
        synonyms: [
            'quando vence',
            'when does it mature',
            'taxa real',
            'real rate',
            'poder de compra',
            'realocar',
            'reallocate',
            'título vence',
            'próximos vencimentos',
            'upcoming maturities'
        ]
    }),
    helpEntry({
        id: 'portfolio-import-operations',
        pt: IMPORT_TEXTS['pt-BR'],
        en: IMPORT_TEXTS.en,
        screen: { path: '/portfolio/assets', pt: 'Meus ativos', en: 'My assets' },
        minRole: 'editor',
        keywords: [
            'importar operações',
            'import trades',
            'b3',
            'relatório da b3',
            'b3 report',
            'extrato avenue',
            'avenue statement',
            'nota de corretagem',
            'brokerage note',
            'pdf',
            'print',
            'screenshot',
            'csv de cripto',
            'crypto csv',
            'binance',
            'proventos',
            'income',
            'dividendos',
            'dividends'
        ],
        synonyms: [
            'importar carteira',
            'import portfolio',
            'subir planilha da b3',
            'upload b3',
            'xlsx',
            'excel',
            'importar extrato da avenue',
            'import avenue statement',
            'foto da tela da corretora'
        ]
    })
];
