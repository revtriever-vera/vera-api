import { DownloadGuide } from './download-guide';

const B3_LINK: { readonly label: string; readonly url: string } = {
    label: 'Área do Investidor da B3',
    url: 'https://www.investidor.b3.com.br/login'
};

const INVESTMENT_GUIDE_LIST: readonly DownloadGuide[] = [
    {
        key: 'b3neg',
        title: 'Negociação da B3 (compras e vendas)',
        where: 'No computador, pelo site da B3. O app da B3 ainda não baixa o Excel.',
        checked: true,
        steps: [
            'Entre em investidor.b3.com.br com CPF e senha. Se nunca entrou, toque em "Primeiro acesso" e crie a senha (é grátis).',
            'No menu da esquerda, abra "Extratos" e escolha a aba "Negociação".',
            'Toque em "Filtrar" e escolha o período: de novembro de 2019 até hoje.',
            'Toque em "Baixar" e escolha "Arquivo em Excel".'
        ],
        links: [B3_LINK],
        notes: [
            'Os dados da B3 começam em novembro de 2019. O que você comprou antes entra pela nota de corretagem ou à mão.',
            'Se o arquivo ficar grande, baixe por ano e mande todos.'
        ]
    },
    {
        key: 'b3mov',
        title: 'Movimentação da B3 (proventos, desdobramentos, transferências)',
        where: 'No mesmo site, logo depois da Negociação.',
        checked: true,
        steps: [
            'Em "Extratos", escolha a aba "Movimentação".',
            'Toque em "Filtrar" e use o mesmo período da Negociação.',
            'Toque em "Baixar" e escolha "Arquivo em Excel".'
        ],
        links: [B3_LINK],
        notes: ['Tesouro Direto, CDB, LCI e LCA comprados por corretora aparecem aqui como aplicações e vencimentos.']
    },
    {
        key: 'avenue',
        title: 'Extrato mensal da Avenue',
        where: 'No app da Avenue.',
        checked: true,
        steps: [
            'Toque em "Olá, seu nome", no topo.',
            'Toque em "Extratos e documentos".',
            'Abra "Extrato Mensal" (também chamado "Extrato na Conta da Clearing").',
            'Escolha o mês e baixe o PDF. Repita para cada mês que quiser trazer.'
        ],
        links: [{ label: 'Ajuda da Avenue', url: 'https://avenue.us/duvidas/como-acessar-o-extrato-na-conta-da-clearing/' }],
        notes: ['O extrato do mês sai até o 5º dia útil do mês seguinte e vem em inglês.']
    },
    {
        key: 'inter',
        title: 'Extrato mensal do Inter (investimentos nos EUA)',
        where: 'No app do Inter.',
        checked: false,
        steps: [
            'Abra "Investir" e depois "Investimentos EUA".',
            'Toque em "Ações, ETFs e REITs".',
            'Toque na engrenagem, no canto de cima, e em "Resumo da conta".',
            'Escolha o mês. O PDF chega no seu e-mail.'
        ],
        links: [
            { label: 'Ajuda do Inter', url: 'https://ajuda.inter.co/investimentos/como-ficam-registrados-os-investimentos-no-exterior' }
        ],
        notes: [
            'Não confunda com "Global › Exportar Extrato": esse é o da conta em dólar, não o dos investimentos.',
            'Em julho de 2025 a custódia mudou de corretora; naquele mês vieram dois extratos. Mande os dois.'
        ]
    },
    {
        key: 'nomad',
        title: 'Extrato mensal da Nomad',
        where: 'No app da Nomad.',
        checked: false,
        steps: [
            'Toque em "Investimentos", depois em "Gerenciar" e em "Documentos".',
            'Toque em "Ações, ETFs e REITs".',
            'Abra "Extratos mensais" e escolha o mês.'
        ],
        links: [
            { label: 'Anúncio da corretora própria da Nomad', url: 'https://www.nomadglobal.com/conteudos/nomad-anuncia-broker-dealer' }
        ],
        notes: [
            'Extratos de antes de meados de 2025 ficam em "Documentos – Nomad Fintech Inc."; os novos, em "Documentos – Nomad Investments Service".'
        ]
    },
    {
        key: 'xp',
        title: 'Extrato mensal da XP Internacional',
        where: 'No app ou no site da XP.',
        checked: false,
        steps: [
            'Abra "Investimento Global".',
            'Toque em "Saldo Conta Investimento Global" e depois em "Extrato".',
            'Em "Extrato Mensal", escolha o mês e toque em "Consultar Extrato".'
        ],
        links: [],
        notes: ['O extrato vem em inglês.']
    },
    {
        key: 'btg',
        title: 'Extrato mensal do BTG Global',
        where: 'No app BTG Pactual Global.',
        checked: false,
        steps: [
            'Abra o app BTG Pactual Global (é separado do app do BTG).',
            'Procure a área de extratos e documentos da conta de investimentos.',
            'Escolha o mês e baixe o PDF.'
        ],
        links: [{ label: 'Contas internacionais do BTG', url: 'https://www.btgpactual.us/international-accounts' }],
        notes: []
    },
    {
        key: 'binance',
        title: 'Histórico de trades da Binance',
        where: 'No site da Binance, no computador.',
        checked: true,
        steps: [
            'Clique no seu perfil e vá em "Orders" › "Spot Order".',
            'Abra "Trade History" e clique em "Export Trade History".',
            'Escolha as datas (até 1 ano por arquivo) e clique em "Generate".',
            'Quando chegar o aviso por e-mail ou SMS, volte e clique em "Download".'
        ],
        links: [{ label: 'Ajuda da Binance', url: 'https://www.binance.com/en/support/faq/detail/e4ff64f2533f4d23a0b3f8f17f510eab' }],
        notes: [
            'É o "Trade History", não o "Transaction History": é ele que traz as compras e vendas.',
            'Para mais de um ano, gere um arquivo por ano e mande todos. O link vale 7 dias.'
        ]
    },
    {
        key: 'coinbase',
        title: 'Extrato da Coinbase',
        where: 'No site da Coinbase.',
        checked: false,
        steps: [
            'Clique no seu perfil e abra "Statements".',
            'Em "Generate custom statement", deixe "all" nos ativos e nos tipos de transação.',
            'Escolha o período e o formato "CSV" e clique em "Generate".',
            'Baixe pelo link que chega no seu e-mail.'
        ],
        links: [{ label: 'Ajuda da Coinbase', url: 'https://help.coinbase.com/en-gb/coinbase/taxes/tools/statements' }],
        notes: []
    },
    {
        key: 'mb',
        title: 'Extrato do Mercado Bitcoin',
        where: 'No site do Mercado Bitcoin.',
        checked: false,
        steps: [
            'Clique em "Extrato".',
            'Deixe em "Extrato Geral", com todas as moedas.',
            'Escolha o ano e clique em "Download" › "Baixar extrato .CSV".',
            'Repita para cada ano desde que abriu a conta.'
        ],
        links: [],
        notes: ['Sai um arquivo por ano, na hora.']
    },
    {
        key: 'selfcustody',
        title: 'Saldos da sua carteira de cripto',
        where: 'No app ou na extensão da carteira (Ledger Live, MetaMask, Trust Wallet e afins).',
        checked: true,
        steps: [
            'Abra a carteira e vá na tela que lista os saldos de cada moeda.',
            'Se a carteira separa por rede (Ethereum, Solana, Bitcoin…), tire um print de cada rede.',
            'Confira que o nome da moeda e a quantidade aparecem inteiros no print.',
            'Mande aqui, no formato que tiver (print, PDF, planilha). Pode mandar vários de uma vez.'
        ],
        links: [],
        notes: [
            'O print não mostra quanto você pagou. Eu registro a quantidade, e você informa o preço médio depois, se quiser acompanhar o lucro.',
            'Nunca mande a frase de recuperação (seed) nem a chave privada. Eu nunca vou pedir.'
        ]
    }
];

export const INVESTMENT_GUIDES: ReadonlyMap<string, DownloadGuide> = new Map<string, DownloadGuide>(
    INVESTMENT_GUIDE_LIST.map((guide: DownloadGuide): [string, DownloadGuide] => [guide.key, guide])
);
