import { helpEntry } from './help-entry';
import { HelpEntry } from './help.types';

export const PORTFOLIO_HELP_ENTRIES: readonly HelpEntry[] = [
    helpEntry({
        id: 'portfolio-overview',
        pt: {
            title: 'Visão geral da carteira',
            body: 'Mostra o total investido e quanto você tem em cada classe de ativo, e quanto isso se afasta da carteira-alvo. Classes fora da faixa de tolerância aparecem em alerta. Com duas pessoas ou mais na conta, dá para filtrar por titular.'
        },
        en: {
            title: 'Portfolio overview',
            body: 'Shows the total invested and how much you hold in each asset class, and how far that is from your target portfolio. Classes outside the tolerance band show an alert. With two or more people on the account, you can filter by holder.'
        },
        screen: { path: '/portfolio', pt: 'Visão geral', en: 'Overview' },
        keywords: [
            'visão geral',
            'overview',
            'total investido',
            'total invested',
            'carteira',
            'portfolio',
            'distribuição',
            'alocação',
            'allocation'
        ],
        synonyms: [
            'quanto tenho investido',
            'how much have i invested',
            'resumo da carteira',
            'classes de ativo',
            'asset classes',
            'alerta',
            'fora da meta'
        ]
    }),
    helpEntry({
        id: 'portfolio-tax-report',
        pt: {
            title: 'Imposto de Renda',
            body: 'Monta, por titular, os bens da B3 para a ficha Bens e Direitos: grupo, código, CNPJ, discriminação e situação em 31/12, cada campo com botão de copiar. Também mostra os rendimentos do ano por ficha e os meses com venda para conferir. Um selo diz se o histórico fecha; o que a Vera não sabe aparece como "Pegue no informe". A Vera não calcula imposto.',
            steps: ['Abra Carteira e escolha Imposto de Renda.', 'Escolha o ano e o titular.', 'Copie cada campo para a declaração.']
        },
        en: {
            title: 'Income tax',
            body: 'Builds, per holder, the B3 assets for the Assets and Rights sheet: group, code, CNPJ, description and position on Dec 31, each field with a copy button. It also shows the year income by sheet and the months with sales to check. A badge says whether the history adds up; what Vera does not know shows as "Get it from the statement". Vera does not compute tax.',
            steps: ['Open Portfolio and choose Income tax.', 'Pick the year and the holder.', 'Copy each field into the return.']
        },
        screen: { path: '/portfolio/tax-report', pt: 'Imposto de Renda', en: 'Income tax' },
        keywords: [
            'imposto de renda',
            'irpf',
            'declaração',
            'bens e direitos',
            'custo médio',
            '31/12',
            'informe de rendimentos',
            'income tax'
        ],
        synonyms: ['declarar ações', 'declarar investimentos', 'como declaro', 'rendimentos isentos', 'tax return']
    }),
    helpEntry({
        id: 'portfolio-evolution',
        pt: {
            title: 'Evolução do patrimônio',
            body: 'Mostra o patrimônio mês a mês desde a primeira operação, a evolução por classe, quanto veio de aporte e quanto veio de valorização, e as classes que mais e menos cresceram. O histórico é montado a partir da Negociação e da Movimentação da B3. Meses com preço estimado aparecem marcados; exterior e cripto ainda não entram no histórico.',
            steps: ['Abra Carteira e escolha a aba Evolução.', 'Escolha o período.', 'Toque num mês para ver valor, aporte e valorização.']
        },
        en: {
            title: 'Net worth evolution',
            body: 'Shows your net worth month by month since the first trade, the evolution by class, how much came from contributions and how much from appreciation, and the classes that grew the most and the least. The history is built from the B3 trading and movement statements. Months with an estimated price are marked; foreign assets and crypto are not in the history yet.',
            steps: [
                'Open Portfolio and choose the Evolution tab.',
                'Pick the period.',
                'Tap a month to see value, contributions and appreciation.'
            ]
        },
        screen: { path: '/portfolio/evolution', pt: 'Evolução', en: 'Evolution' },
        keywords: ['evolução', 'evolution', 'histórico', 'history', 'mês a mês', 'aportes', 'contributions', 'valorização', 'appreciation'],
        synonyms: [
            'quanto cresceu',
            'how much did it grow',
            'quanto aportei',
            'how much did i invest',
            'patrimônio no tempo',
            'gráfico do patrimônio',
            'net worth chart'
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
            title: 'Carteira-alvo',
            body: 'Define quanto do patrimônio você quer em cada classe e, dentro da classe, quanto em cada ativo. A visão geral recalcula quando você salva. A faixa de tolerância evita alerta por desvios pequenos. As metas das classes precisam somar 100%.',
            steps: ['Abra Carteira-alvo.', 'Ajuste o percentual de cada classe.', 'Salve. Para o detalhe por ativo, abra a classe.']
        },
        en: {
            title: 'Target portfolio',
            body: 'Sets how much of your net worth you want in each class and, inside a class, in each asset. The overview recalculates when you save. The tolerance band avoids alerts for small deviations. Class targets must add up to 100%.',
            steps: ['Open Target portfolio.', 'Adjust the percentage of each class.', 'Save. For the per-asset split, open the class.']
        },
        screen: { path: '/portfolio/targets', pt: 'Carteira-alvo', en: 'Target portfolio' },
        minRole: 'editor',
        keywords: [
            'carteira-alvo',
            'carteira alvo',
            'target portfolio',
            'meta por classe',
            'percentual',
            'tolerância',
            'tolerance',
            'rebalancear'
        ],
        synonyms: [
            'definir meta',
            'mudar meta',
            'change target',
            'quanto quero em cada classe',
            'faixa de tolerância',
            'carteira ideal',
            'alocação ideal'
        ]
    }),
    helpEntry({
        id: 'portfolio-contribution',
        pt: {
            title: 'Onde aportar',
            body: 'Você diz quanto vai investir e a Vera divide o valor entre as classes que estão abaixo da meta, sem vender nada. Objetivos atrasados recebem primeiro, se você deixar a opção ligada. Precisa de ativos e de carteira-alvo cadastrados.',
            steps: ['Abra Onde aportar.', 'Informe o valor do aporte.', 'Veja a divisão por classe.']
        },
        en: {
            title: 'Where to contribute',
            body: 'You enter how much you will invest and Vera splits it across the classes that are below target, selling nothing. Late goals receive first if you leave that option on. It needs assets and a target portfolio to be set up.',
            steps: ['Open Where to contribute.', 'Enter the contribution amount.', 'See the split by class.']
        },
        screen: { path: '/portfolio/contribution', pt: 'Onde aportar', en: 'Where to contribute' },
        keywords: ['onde aportar', 'where to contribute', 'aporte', 'aportar', 'contribution', 'contribute', 'investir'],
        synonyms: [
            'quanto investir em cada classe',
            'dividir o aporte',
            'split contribution',
            'onde colocar o dinheiro',
            'where to put money',
            'aporte inteligente'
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
            body: 'Na aba Renda fixa de Meus ativos, a Vera mostra a taxa real e o poder de compra de cada título, a cobertura do FGC por emissor e os próximos vencimentos, com o valor bruto estimado na data. Quando um título vence, o botão Realocar leva a Onde aportar.',
            steps: ['Abra Meus ativos.', 'Escolha a aba Renda fixa.', 'Veja Próximos vencimentos e use Realocar.']
        },
        en: {
            title: 'Fixed income and maturities',
            body: 'On the Fixed income tab of My assets, Vera shows each bond real rate and purchasing power, FGC coverage by issuer and the upcoming maturities, with the estimated gross value on the date. When a bond matures, the Reallocate button leads to Where to contribute.',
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
            'agenda de vencimentos'
        ]
    }),
    helpEntry({
        id: 'portfolio-import-operations',
        pt: {
            title: 'Importar operações',
            body: 'Envie o relatório da B3 (.xlsx ou CSV), o CSV de cripto da Binance, Mercado Bitcoin ou Coinbase, ou, lidos por modelo de linguagem com sua confirmação, nota de corretagem em PDF, print da corretora ou extrato mensal da Avenue em PDF. Até 10 MB. Você confere as linhas e o efeito na carteira antes de gravar. Na Avenue, tudo entra em dólar, com o valor em real pelo PTAX do dia; opções e renda fixa ficam de fora. Importe os meses em ordem. Proventos não mudam a posição.',
            steps: ['Abra Meus ativos.', 'Escolha Importar operações.', 'Envie o relatório, confira as linhas e confirme.']
        },
        en: {
            title: 'Import trades',
            body: 'Send the B3 report (.xlsx or CSV), the crypto CSV from Binance, Mercado Bitcoin or Coinbase, or, read by a language model with your confirmation, a brokerage note as PDF, a broker screenshot or the monthly Avenue statement as PDF. Up to 10 MB. You check the lines and the effect on the portfolio before saving. For Avenue, everything comes in dollars with the value in reais at the day PTAX rate; options and fixed income are left out. Import the months in order. Income does not change the position.',
            steps: ['Open My assets.', 'Choose Import trades.', 'Send the report, check the lines and confirm.']
        },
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
