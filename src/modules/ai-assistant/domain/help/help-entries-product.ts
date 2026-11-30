import { helpEntry } from './help-entry';
import { HelpEntry } from './help.types';

export const PRODUCT_HELP_ENTRIES: readonly HelpEntry[] = [
    helpEntry({
        id: 'plan-free',
        pt: {
            title: 'O que o Free inclui',
            body: 'O Free tem a carteira e os gastos completos, sem custo e sem prazo: ativos, carteira-alvo, Onde aportar, objetivos, renda fixa, Open Finance, importação de extrato, categorias e regras, Onde cortar, assinaturas, pessoas na conta e exportação em planilha. Também tem Perguntar à Vera, os resumos em texto, o Google Agenda e, em Aprender, o Raio-X do mês e os documentos dos seus ativos, com 500 créditos por mês por conta. Só a Vera no WhatsApp é do Premium.'
        },
        en: {
            title: 'What Free includes',
            body: 'Free has the full portfolio and spending, at no cost and with no time limit: assets, target portfolio, Where to contribute, goals, fixed income, Open Finance, statement import, categories and rules, Where to cut, subscriptions, people on the account and spreadsheet export. It also has Ask Vera, text summaries, Google Calendar and, on Learn, the Monthly X-ray and the documents of your assets, with 500 credits per month per account. Only Vera on WhatsApp is Premium.'
        },
        screen: { path: '/settings/plan', pt: 'Plano e uso', en: 'Plan and usage' },
        minRole: 'owner',
        keywords: ['free', 'grátis', 'gratuito', 'plano free', 'free plan', 'sem custo', 'no cost', 'o que inclui', 'what is included'],
        synonyms: ['é de graça', 'is it free', 'o que é pago', 'what is paid', 'tem custo', 'quanto custa usar', 'limites do free']
    }),
    helpEntry({
        id: 'plan-premium',
        pt: {
            title: 'O que o Premium inclui',
            body: 'O Premium custa R$ 14,90 por mês, em Pix ou cartão, e vale para todas as pessoas da conta. Ele dobra os créditos para 1.000 por mês por conta e traz a Vera no WhatsApp, com os lembretes da agenda por mensagem. O WhatsApp é a única função só do Premium: o resto já está no Free. Cancele quando quiser, sem multa.'
        },
        en: {
            title: 'What Premium includes',
            body: 'Premium costs R$ 14.90 per month, by Pix or card, and covers every person on the account. It doubles the credits to 1,000 per month per account and adds Vera on WhatsApp, with calendar reminders by message. WhatsApp is the only Premium-only feature: everything else is already on Free. Cancel any time, with no fee.'
        },
        screen: { path: '/settings/plan', pt: 'Plano e uso', en: 'Plan and usage' },
        minRole: 'owner',
        plans: 'premium',
        keywords: [
            'premium',
            'preço',
            'price',
            'quanto custa',
            'how much',
            'r$ 14,90',
            'assinar o premium',
            'subscribe to premium',
            'valor'
        ],
        synonyms: [
            'o que o premium tem',
            'what does premium have',
            'vale a pena o premium',
            'tem teste grátis',
            'free trial',
            'trial',
            'mensalidade'
        ]
    }),
    helpEntry({
        id: 'premium-quota',
        pt: {
            title: 'Créditos do mês',
            body: 'Perguntar à Vera, os resumos, o Raio-X do mês e, no Premium, o WhatsApp dividem os créditos do mês por conta: 500 no Free e 1.000 no Premium, mostrados numa barra de uso. Há aviso perto do fim. Quando os créditos acabam, essas funções pausam até o mês virar, sem cobrança extra, e o resto da Vera segue normal. No Free, o Premium dobra os créditos.'
        },
        en: {
            title: 'Monthly credits',
            body: 'Ask Vera, summaries, the Monthly X-ray and, on Premium, WhatsApp share the monthly credits per account: 500 on Free and 1,000 on Premium, shown on a usage bar. There is a warning near the end. When the credits run out, those features pause until the month turns, with no extra charge, and the rest of Vera keeps working. On Free, Premium doubles the credits.'
        },
        screen: { path: '/settings/plan', pt: 'Plano e uso', en: 'Plan and usage' },
        minRole: 'owner',
        keywords: [
            'cota',
            'quota',
            'créditos de ia',
            'ai credits',
            'limite de ia',
            'ai limit',
            'limite de uso',
            'usage limit',
            'pausado',
            'paused',
            'cota esgotada',
            'quota used up',
            'teto'
        ],
        synonyms: [
            'por que pausou',
            'why did it pause',
            'quando volta',
            'when does it return',
            'cobrança extra',
            'extra charge',
            'acabou a cota'
        ]
    }),
    helpEntry({
        id: 'summaries',
        pt: {
            title: 'Resumos em texto',
            body: 'Em qualquer plano, a Vera escreve em 3 ou 4 frases o que mudou no mês, como chegar à meta de economia e o que está fora da meta na carteira, e um parágrafo no Raio-X do mês. Os resumos aparecem nas telas Resumo do mês, Onde cortar e Visão geral, e o do Raio-X no post do mês em Aprender. Antes do primeiro, você precisa permitir o envio de totais agregados. Eles usam a cota de uso do mês.'
        },
        en: {
            title: 'Text summaries',
            body: 'On every plan, Vera writes in 3 or 4 sentences what changed in the month, how to reach the savings goal and what is off target in the portfolio, and a paragraph in the Monthly X-ray. Summaries appear on the Month summary, Where to cut and Overview screens, and the X-ray one in the month post on Learn. Before the first one, you must allow sending aggregated totals. They use the monthly usage quota.'
        },
        screen: { path: '/spending', pt: 'Resumo do mês', en: 'Month summary' },
        keywords: ['resumos', 'summaries', 'resumo em texto', 'text summary', 'explicação', 'explanation'],
        synonyms: [
            'por que gastei mais',
            'why did i spend more',
            'explicar o mês',
            'explain the month',
            'texto sobre meus números',
            'o que mudou no mês'
        ]
    }),
    helpEntry({
        id: 'send-permission',
        pt: {
            title: 'Permissão de envio de dados',
            body: 'Para os resumos, a Vera envia totais agregados a um modelo de linguagem, por um serviço da Vercel. Nomes de pessoas e de estabelecimentos, descrições das transações, contas e credenciais nunca são enviados. Em Ver o que é enviado você confere o conteúdo. Desligado, nada é enviado e os resumos somem das telas.',
            steps: ['Abra Dados e privacidade, em Configurações.', 'Desligue o envio de totais agregados.']
        },
        en: {
            title: 'Data sending permission',
            body: 'For the summaries, Vera sends aggregated totals to a language model, through a Vercel service. Names of people and merchants, transaction descriptions, accounts and credentials are never sent. In See what is sent you can check the content. When off, nothing is sent and the summaries disappear from the screens.',
            steps: ['Open Data and privacy, in Settings.', 'Turn off sending aggregated totals.']
        },
        screen: { path: '/settings/privacy', pt: 'Dados e privacidade', en: 'Data and privacy' },
        keywords: [
            'permissão',
            'permission',
            'enviado',
            'sent',
            'ver o que é enviado',
            'see what is sent',
            'modelo de linguagem',
            'language model',
            'vercel',
            'totais agregados'
        ],
        synonyms: [
            'o que vocês enviam',
            'what do you send',
            'desligar envio',
            'turn off sending',
            'meus dados vão para onde',
            'where does my data go',
            'privacidade do modelo'
        ]
    }),
    helpEntry({
        id: 'ask-vera',
        pt: {
            title: 'Perguntar à Vera',
            body: 'Painel de perguntas aberto de qualquer tela, em qualquer plano. Sem a permissão de envio, responde como usar a Vera, sem olhar os seus dados. Com ela ligada, responde também sobre os seus gastos e a sua carteira, inclusive quanto dos seus gastos os seus investimentos já pagam e quanto falta para pagarem tudo. Só a sua pergunta, sem CPF, e-mail ou telefone, vai a um modelo de linguagem. Usa os créditos do mês: 500 no Free e 1.000 no Premium. A conversa fica guardada por 30 dias.'
        },
        en: {
            title: 'Ask Vera',
            body: 'A question panel you can open from any screen, on every plan. Without the sending permission, it answers how to use Vera, without looking at your data. With it on, it also answers about your spending and portfolio, including how much of your spending your investments already pay and how far they are from paying all of it. Only your question, without ID numbers, email or phone, goes to a language model. It uses the monthly credits: 500 on Free and 1,000 on Premium. The conversation is kept for 30 days.'
        },
        keywords: ['perguntar à vera', 'ask vera', 'painel', 'panel', 'chat', 'conversa', 'conversation', 'pergunta', 'question'],
        synonyms: [
            'falar com a vera',
            'talk to vera',
            'o que a vera responde',
            'what does vera answer',
            'o que você sabe fazer',
            'what can you do',
            'histórico da conversa',
            'apagar conversa',
            'delete conversation',
            'ajuda'
        ]
    }),
    helpEntry({
        id: 'self-hosting',
        pt: {
            title: 'Auto-hospedagem',
            body: 'A Vera é código aberto, sob a licença AGPL-3.0, e pode rodar no seu servidor. Na versão auto-hospedada, você cadastra as suas chaves de modelo de linguagem, WhatsApp e Google em Integrações. Sem a chave, a função some. Essa versão não tem planos nem cobrança.'
        },
        en: {
            title: 'Self-hosting',
            body: 'Vera is open source, under the AGPL-3.0 license, and can run on your own server. In the self-hosted version, you register your own language model, WhatsApp and Google keys in Integrations. Without the key, the feature disappears. That version has no plans and no billing.'
        },
        keywords: [
            'auto-hospedagem',
            'self-hosting',
            'auto-hospedada',
            'self-hosted',
            'código aberto',
            'open source',
            'agpl',
            'servidor',
            'server',
            'github'
        ],
        synonyms: ['rodar no meu servidor', 'run on my server', 'instalar a vera', 'install vera', 'licença', 'license', 'docker']
    }),
    helpEntry({
        id: 'vera-limits',
        pt: {
            title: 'O que a Vera não faz',
            body: 'A Vera não faz Pix nem pagamentos: ela só lê os seus dados. Não recomenda comprar ou vender ativo. Explica, compara e mostra a carteira contra a meta que você definiu. Não classifica transações por modelo de linguagem: a categoria vem do banco, de um dicionário e das suas regras. Não cancela assinaturas.'
        },
        en: {
            title: 'What Vera does not do',
            body: 'Vera does not do Pix or payments: it only reads your data. It does not recommend buying or selling an asset. It explains, compares and shows the portfolio against the target you set. It does not classify transactions with a language model: the category comes from the bank, a dictionary and your rules. It does not cancel subscriptions.'
        },
        keywords: [
            'não faz',
            'does not do',
            'limites',
            'limits',
            'pix',
            'pagamento',
            'payment',
            'recomendação',
            'recommendation',
            'comprar',
            'vender',
            'buy',
            'sell'
        ],
        synonyms: [
            'a vera paga conta',
            'can vera pay',
            'a vera recomenda ação',
            'does vera recommend stocks',
            'o que não dá para fazer',
            'transferir dinheiro',
            'transfer money',
            'consultoria'
        ]
    }),
    helpEntry({
        id: 'learn',
        pt: {
            title: 'Aprender: o que saiu sobre os seus ativos e o que estudar',
            body: 'Aprender é um feed, do mais novo para o mais antigo: os documentos oficiais dos ativos que você tem (fatos relevantes, comunicados, resultados, informes), com resumo curto e todo o histórico, e o Raio-X de cada mês, que abre o mês completo. Entre eles vêm materiais da CVM, do Banco Central, do Tesouro Direto e da B3, e no topo até 3 sugestões pelo que a sua carteira e os seus gastos mostram, com o motivo. A busca acha por ativo, ticker ou assunto; os filtros Seus ativos e Estudo separam documentos e materiais.'
        },
        en: {
            title: 'Learn: what came out about your assets and what to study',
            body: 'Learn is a feed, newest first: the official documents of the assets you hold (relevant facts, notices, results, reports), with a short summary and the whole history, and the Monthly X-ray of each month, which opens the full month. Between them come materials from CVM, Banco Central, Tesouro Direto and B3, and at the top up to 3 suggestions from what your portfolio and spending show, with the reason. Search finds by asset, ticker or subject; the Your assets and Study filters split documents and materials.'
        },
        screen: { path: '/learn', pt: 'Aprender', en: 'Learn' },
        keywords: [
            'aprender',
            'learn',
            'estudar',
            'study',
            'material',
            'biblioteca',
            'library',
            'educação financeira',
            'financial education',
            'saber mais',
            'learn more',
            'o que mudou',
            'o que mudou na carteira',
            'what changed',
            'notícias dos meus ativos',
            'notícias da carteira',
            'news about my assets',
            'fato relevante',
            'relevant fact',
            'comunicado ao mercado',
            'documentos dos ativos',
            'raio-x',
            'raio-x do mês',
            'monthly x-ray',
            'resumo do mês da carteira',
            'feed'
        ],
        synonyms: [
            'onde fico sabendo mais sobre investimentos',
            'where can i learn about investing',
            'o que devo ler',
            'what should i read',
            'curso de investimentos',
            'entender investimentos',
            'understand investing',
            'se aprofundar',
            'entenda',
            'como foi meu mês',
            'como foi minha carteira no mês',
            'how was my month',
            'o que saiu sobre a empresa',
            'informe mensal do fundo'
        ]
    })
];
