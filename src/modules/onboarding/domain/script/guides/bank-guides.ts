import { DownloadGuide, GuideView } from './download-guide';

const CARD_BY_SYNC: string = 'Para o cartão, a sincronização automática é o mais prático.';

const BANK_GUIDE_LIST: readonly DownloadGuide[] = [
    {
        key: 'nubank',
        title: 'Extrato do Nubank',
        where: 'No app do Nubank.',
        checked: false,
        steps: [
            'Na área da conta, toque em "Exportar extrato".',
            'Escolha o mês e o formato OFX.',
            'O arquivo chega no seu e-mail em alguns minutos.'
        ],
        links: [],
        notes: ['A fatura fechada do cartão também exporta em OFX: abra a fatura e toque em compartilhar.']
    },
    {
        key: 'itau',
        title: 'Extrato do Itaú',
        where: 'No internet banking, no computador. O app só gera PDF.',
        checked: false,
        steps: [
            'Vá em "Conta Corrente" › "Extrato".',
            'Escolha o período (até 60 dias por vez).',
            'Clique em "Salvar em outros formatos" e escolha "OFX/Money 2000".'
        ],
        links: [],
        notes: ['A fatura do cartão só sai em PDF. Pode mandar que eu leio, ou use a sincronização automática.']
    },
    {
        key: 'bradesco',
        title: 'Extrato do Bradesco',
        where: 'No internet banking, no computador.',
        checked: false,
        steps: [
            'Vá em "Saldos e Extratos" › "Extrato Mensal / Por Período".',
            'Escolha o período (até 60 dias) e clique em "Buscar".',
            'Clique em "Salvar como arquivo" e escolha "OFX (Money 2000 em diante)".'
        ],
        links: [],
        notes: [CARD_BY_SYNC]
    },
    {
        key: 'bb',
        title: 'Extrato do Banco do Brasil',
        where: 'No internet banking, no computador.',
        checked: false,
        steps: [
            'Vá em "Conta Corrente" › "Extrato".',
            'Escolha o mês (até os últimos 60 dias).',
            'Clique em "Salvar" e escolha "Money 2000+ (ofx)".'
        ],
        links: [],
        notes: [CARD_BY_SYNC]
    },
    {
        key: 'caixa',
        title: 'Extrato da Caixa',
        where: 'No internet banking, no computador.',
        checked: false,
        steps: [
            'Vá em "Minha Conta" › "Extrato em Arquivo".',
            'Escolha o período (até 60 dias).',
            'Marque "Gerar Arquivo para Gerenciadores Financeiros", escolha "OFX" e clique em "Continuar".'
        ],
        links: [],
        notes: []
    },
    {
        key: 'santander',
        title: 'Extrato do Santander',
        where: 'No internet banking, no computador.',
        checked: false,
        steps: [
            'Vá em "Conta Corrente" › "Extrato (Money)".',
            'Escolha o período e clique em "Exportar".',
            'Escolha "Money 2000 ou superior" e confirme.'
        ],
        links: [],
        notes: [CARD_BY_SYNC]
    },
    {
        key: 'interbank',
        title: 'Extrato do Inter',
        where: 'No internet banking do Inter.',
        checked: false,
        steps: [
            'Vá em "Conta Digital" › "Extrato".',
            'Escolha o período (até 2 anos por vez) e clique em "Consultar".',
            'Clique em "Exportar OFX".'
        ],
        links: [{ label: 'Blog do Inter', url: 'https://blog.inter.co/super-extrato-inter' }],
        notes: []
    },
    {
        key: 'c6bank',
        title: 'Extrato do C6 Bank',
        where: 'No app do C6.',
        checked: false,
        steps: [
            'Toque em "Ver extrato" e depois em "exportar extrato".',
            'Escolha o período (até 180 dias).',
            'O arquivo chega no seu e-mail.'
        ],
        links: [],
        notes: ['Se o arquivo vier em PDF, use o Web Banking, que exporta OFX.']
    },
    {
        key: 'pagbank',
        title: 'Extrato do PagBank',
        where: 'No app do PagBank.',
        checked: false,
        steps: [
            'Toque em "Extrato", na barra de baixo.',
            'Toque nos três pontos e em "Exportar Extrato".',
            'Escolha o período e o formato (OFX ou CSV). O arquivo chega no seu e-mail.'
        ],
        links: [{ label: 'Blog do PagBank', url: 'https://blog.pagbank.com.br/extrato-pagbank' }],
        notes: []
    },
    {
        key: 'otherbank',
        title: 'Extrato de outro banco',
        where: 'Quase sempre no internet banking, no computador.',
        checked: false,
        steps: [
            'Abra o extrato da conta.',
            'Procure "Exportar", "Salvar como" ou "Salvar em outros formatos".',
            'Escolha OFX (às vezes aparece como "Money"). Se não tiver, CSV.'
        ],
        links: [],
        notes: []
    }
];

export const PLUGGY_GUIDE: GuideView = {
    key: 'pluggy',
    title: 'Ligar a sincronização automática',
    where: 'Para configurar o serviço de Open Finance que a Vera usa (Pluggy), você vai acessar dois sites. Leva uns 10 minutos na primeira vez.',
    checked: true,
    reviewedOn: '2026-12-15',
    steps: [
        'Em "Conectar bancos", crie sua conta, toque em "Conectar Minha Conta" e autorize cada banco no aplicativo dele.',
        'Cadastre-se como desenvolvedor no "Painel", ligue "MeuPluggy" em "Personalização" › "Conectores" e, em "Aplicações", crie uma aplicação e copie o "Client ID" e o "Client Secret".',
        'Cole as duas chaves aqui, juntas ou separadas, em qualquer ordem, para a Vera testar.',
        'Na janela que a Vera abrir, entre com o e-mail do passo 1 para trazer seus bancos automaticamente.'
    ],
    links: [
        { label: 'Conectar bancos', url: 'https://meu.pluggy.ai' },
        { label: 'Painel', url: 'https://dashboard.pluggy.ai' },
        { label: 'Personalização', url: 'https://dashboard.pluggy.ai/customization' },
        { label: 'Aplicações', url: 'https://dashboard.pluggy.ai/applications' }
    ],
    notes: [
        'Copie o Client Secret assim que criar a aplicação. Ele só aparece uma vez.',
        'O uso pessoal é grátis para até 5 bancos. O aviso de teste de 15 dias do painel não limita esse uso.'
    ]
};

export const BANK_GUIDES: ReadonlyMap<string, DownloadGuide> = new Map<string, DownloadGuide>(
    BANK_GUIDE_LIST.map((guide: DownloadGuide): [string, DownloadGuide] => [guide.key, guide])
);
