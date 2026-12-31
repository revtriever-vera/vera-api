import { helpEntry } from './help-entry';
import { HelpEntry } from './help.types';

export const SPENDING_HELP_ENTRIES: readonly HelpEntry[] = [
    helpEntry({
        id: 'spending-summary',
        pt: {
            title: 'Resumo do mês',
            body: 'Abre com cinco indicadores: Renda, Gastos, Guardado, Meta e, com carteira, Seus investimentos pagam, a parte dos seus gastos que a renda dos investimentos cobre. Abaixo, Para onde foi o dinheiro mostra o gasto de cada categoria contra a sua média, e depois vêm as assinaturas e contas. Meses ainda abertos têm números parciais. Transações sem categoria ficam fora da conta até você categorizar. Escolha outro mês para comparar.'
        },
        en: {
            title: 'Month summary',
            body: 'It opens with five indicators: Income, Spending, Saved, Goal and, with a portfolio, Your investments pay, the part of your spending that the income of your investments covers. Below, Where the money went shows each category spending against your average, followed by subscriptions and bills. Months still open have partial numbers. Transactions with no category stay out of the math until you categorize them. Pick another month to compare.'
        },
        screen: { path: '/spending', pt: 'Resumo do mês', en: 'Month summary' },
        keywords: [
            'resumo do mês',
            'month summary',
            'gastos',
            'spending',
            'despesas',
            'expenses',
            'renda',
            'income',
            'sobrou',
            'left over'
        ],
        synonyms: [
            'quanto gastei',
            'how much did i spend',
            'gastos por categoria',
            'spending by category',
            'balanço do mês',
            'fechamento do mês',
            'seus investimentos pagam',
            'your investments pay'
        ]
    }),
    helpEntry({
        id: 'spending-transactions',
        pt: {
            title: 'Transações',
            body: 'Lista as transações do mês. A maior parte é classificada pela categoria do banco, por um dicionário de estabelecimentos e pelas suas regras. O que sobra, você categoriza uma vez e marca Sempre para criar uma regra. Pix para pessoa física costuma ficar sem categoria.',
            steps: ['Abra Transações.', 'Escolha a categoria da transação.', 'Marque Sempre para criar a regra.']
        },
        en: {
            title: 'Transactions',
            body: 'Lists the transactions of the month. Most are classified by the bank category, a merchant dictionary and your own rules. For the rest, you pick a category once and tick Always to create a rule. Pix to a person usually stays uncategorized.',
            steps: ['Open Transactions.', 'Choose the category of the transaction.', 'Tick Always to create the rule.']
        },
        screen: { path: '/spending/transactions', pt: 'Transações', en: 'Transactions' },
        minRole: 'editor',
        keywords: [
            'transações',
            'transactions',
            'categorizar',
            'categorize',
            'sem categoria',
            'uncategorized',
            'trocar categoria',
            'change category'
        ],
        synonyms: ['corrigir categoria', 'fix category', 'lançamentos', 'extrato', 'statement', 'ver gastos', 'pix sem categoria']
    }),
    helpEntry({
        id: 'spending-recurring',
        pt: {
            title: 'Assinaturas e contas',
            body: 'Mostra o que se repete no seu extrato, quanto custa por mês e por ano. Com 3 meses de extrato a Vera acha as cobranças e você confirma. Sugestões não entram nos totais até a confirmação. A Vera não cancela nada: cancele no app ou no site do serviço.'
        },
        en: {
            title: 'Subscriptions and bills',
            body: 'Shows what repeats in your statement and what it costs per month and per year. With 3 months of statements Vera finds the charges and you confirm them. Suggestions stay out of the totals until confirmed. Vera does not cancel anything: cancel in the service app or website.'
        },
        screen: { path: '/spending/recurring', pt: 'Assinaturas e contas', en: 'Subscriptions and bills' },
        minRole: 'editor',
        keywords: [
            'assinaturas',
            'subscriptions',
            'recorrentes',
            'recurring',
            'contas fixas',
            'bills',
            'cobranças',
            'charges',
            'mensalidade'
        ],
        synonyms: [
            'quanto pago de assinatura',
            'cancelar assinatura',
            'cancel subscription',
            'streaming',
            'cobrança repetida',
            'gastos fixos'
        ]
    }),
    helpEntry({
        id: 'spending-cuts',
        pt: {
            title: 'Onde cortar',
            body: 'Em Sua meta, você move a meta de economia e vê quanto ela dá por mês e quanto você guardou. Em Limites, a Vera sugere um teto só para os gastos flexíveis: corta primeiro o que subiu acima da sua média e só passa disso se ainda faltar; as categorias sem corte ficam agrupadas. Com objetivos, dá para usar o que eles pedem por mês como meta. Mexer no controle só simula; a meta vale no resumo do mês depois de Salvar meta.'
        },
        en: {
            title: 'Where to cut',
            body: 'In Your goal, you move the savings goal and see what it means per month and how much you saved. In Limits, Vera suggests a cap only for flexible spending: it cuts first what rose above your average and goes beyond that only if something is still missing; categories with no cut are grouped. With goals, you can use what they ask per month as the target. Moving the slider only simulates; the goal counts in the month summary after Save goal.'
        },
        screen: { path: '/spending/cuts', pt: 'Onde cortar', en: 'Where to cut' },
        keywords: [
            'onde cortar',
            'where to cut',
            'cortes',
            'cuts',
            'limites',
            'limits',
            'cortar gastos',
            'cut spending',
            'economizar',
            'save money'
        ],
        synonyms: ['reduzir gastos', 'reduce spending', 'limite por categoria', 'category limit', 'sugestão de corte', 'gastar menos']
    }),
    helpEntry({
        id: 'savings-goal',
        pt: {
            title: 'Meta de economia',
            body: 'É a parte da renda que você quer guardar por mês, em porcentagem. Você a ajusta em Onde cortar e salva. Sem renda registrada no mês, a meta não é calculada. Se você guardar mais que a meta, o botão Aportar leva o que passou para a carteira.',
            steps: ['Abra Onde cortar.', 'Mova o controle Meta de economia.', 'Escolha Salvar meta.']
        },
        en: {
            title: 'Savings goal',
            body: 'It is the share of your income you want to save each month, as a percentage. You adjust it in Where to cut and save it. With no income recorded for the month, the goal is not calculated. If you save more than the goal, the Invest button takes the extra to the portfolio.',
            steps: ['Open Where to cut.', 'Move the Savings goal slider.', 'Choose Save goal.']
        },
        screen: { path: '/spending/cuts', pt: 'Onde cortar', en: 'Where to cut' },
        minRole: 'editor',
        keywords: ['meta de economia', 'savings goal', 'taxa de poupança', 'savings rate', 'guardar por mês', 'save per month', 'meta'],
        synonyms: [
            'mudar a meta de economia',
            'change savings goal',
            'quanto quero guardar',
            'porcentagem da renda',
            'percent of income',
            'definir renda'
        ]
    }),
    helpEntry({
        id: 'categories-and-rules',
        pt: {
            title: 'Categorias e regras',
            body: 'Fica em Transações, no painel Categorias e regras. Uma regra manda as transações parecidas sempre para a mesma categoria. Ela vale mais que o dicionário e que o banco, e menos que uma correção sua. A regra compara a descrição inteira ou parte dela, para saídas, entradas ou ambas. Excluir uma regra devolve as transações à categorização automática.',
            steps: [
                'Abra Gastos › Transações e escolha Categorias e regras.',
                'Escolha Nova regra.',
                'Defina o texto, o sentido e a categoria.'
            ]
        },
        en: {
            title: 'Categories and rules',
            body: 'It is in Transactions, in the Categories and rules panel. A rule always sends similar transactions to the same category. It outranks the dictionary and the bank, and ranks below a correction of yours. The rule matches the whole description or part of it, for outflows, inflows or both. Deleting a rule returns the transactions to automatic categorization.',
            steps: [
                'Open Spending › Transactions and choose Categories and rules.',
                'Choose New rule.',
                'Set the text, the direction and the category.'
            ]
        },
        screen: { path: '/spending/transactions', pt: 'Transações', en: 'Transactions' },
        minRole: 'editor',
        keywords: ['regras', 'rules', 'categorias', 'categories', 'regra de categoria', 'category rule', 'nova regra', 'new rule'],
        synonyms: [
            'sempre categorizar',
            'always categorize',
            'criar categoria',
            'automatizar categoria',
            'excluir regra',
            'delete rule',
            'categorização automática'
        ]
    }),
    helpEntry({
        id: 'import-statement',
        pt: {
            title: 'Importar extrato',
            body: 'Funciona com qualquer banco: exporte o extrato ou a fatura em OFX ou CSV, de até 5 MB, e envie. Você confere a prévia antes de importar. Se o CSV for de outro formato, indique onde estão a data, a descrição e o valor. Importar o mesmo arquivo de novo ignora as transações repetidas.',
            steps: ['Abra Bancos, em Configurações.', 'Escolha Importar extrato.', 'Envie o arquivo, confira a prévia e importe.']
        },
        en: {
            title: 'Import a statement',
            body: 'It works with any bank: export the statement or card bill as OFX or CSV, up to 5 MB, and send it. You check the preview before importing. If the CSV has another format, say where the date, the description and the amount are. Importing the same file again skips repeated transactions.',
            steps: ['Open Banks, in Settings.', 'Choose Import statement.', 'Send the file, check the preview and import.']
        },
        screen: { path: '/settings/banks', pt: 'Bancos', en: 'Banks' },
        minRole: 'editor',
        keywords: ['importar extrato', 'import statement', 'ofx', 'csv', 'extrato', 'statement', 'fatura', 'card bill', 'importar'],
        synonyms: ['subir extrato', 'upload statement', 'enviar arquivo do banco', 'baixar extrato', 'importar fatura', 'planilha do banco']
    }),
    helpEntry({
        id: 'connect-bank',
        pt: {
            title: 'Conectar banco',
            body: 'Os gastos chegam pelo Open Finance. Você escolhe o banco, informa o CPF e autoriza no app do banco. É só leitura: a senha do banco nunca passa pela Vera e nada sai da sua conta. Na autorização, o banco mostra "Celcoin", que é a instituição que recebe a autorização. Só o Dono ou um Editor conecta e desconecta bancos.',
            steps: ['Abra Bancos, em Configurações.', 'Escolha o banco e informe seu CPF.', 'Autorize no app do banco e volte para a Vera.']
        },
        en: {
            title: 'Connect a bank',
            body: 'Spending arrives through Open Finance. You choose your bank, enter your CPF and authorize in the bank app. It is read-only: your bank password never goes through Vera and nothing leaves your account. During authorization, the bank shows "Celcoin", the institution that receives the authorization. Only the Owner or an Editor connects and disconnects banks.',
            steps: ['Open Banks, in Settings.', 'Choose your bank and enter your CPF.', 'Authorize in the bank app and return to Vera.']
        },
        screen: { path: '/settings/banks', pt: 'Bancos', en: 'Banks' },
        minRole: 'editor',
        keywords: ['conectar banco', 'connect bank', 'open finance', 'bancos', 'banks', 'conexão', 'connection', 'celcoin'],
        synonyms: [
            'ligar o banco',
            'link bank account',
            'sincronizar banco',
            'sync bank',
            'sincronização automática',
            'automatic sync',
            'integração com banco',
            'autorizar banco',
            'authorize bank'
        ]
    }),
    helpEntry({
        id: 'spending-inbox',
        pt: {
            title: 'Extrato por e-mail',
            body: 'Cada conta tem um endereço de e-mail da Vera. Encaminhe para ele o extrato ou a fatura do banco, ou configure o Gmail ou o Outlook para encaminhar automaticamente. A Vera lê só os anexos (OFX, CSV, PDF ou imagem) e nunca abre os links. PDF e imagem são lidos por um modelo de linguagem: as descrições das transações vão para ele e cada leitura conta no limite mensal do plano. O e-mail de um remetente novo espera você tocar em Aceitar e ler; os próximos dele chegam lidos. Você confere o que chegou e toca em Salvar nos gastos. Só o Dono ou um Editor vê o endereço e salva.',
            steps: [
                'Abra Gastos › Extrato por e-mail.',
                'Copie o seu endereço da Vera e encaminhe para ele o e-mail do banco com o extrato anexado.',
                'Quando o e-mail aparecer em O que chegou, confira e toque em Salvar nos gastos.'
            ]
        },
        en: {
            title: 'Statements by e-mail',
            body: 'Each account has a Vera e-mail address. Forward the bank statement or invoice to it, or set Gmail or Outlook to forward them for you. Vera reads only the attachments (OFX, CSV, PDF or image) and never opens links. PDFs and images are read by a language model: the transaction descriptions go to it and each reading counts toward the monthly limit of the plan. An e-mail from a new sender waits until you tap Accept and read; the next ones from it arrive read. You check what arrived and tap Save to spending. Only the Owner or an Editor sees the address and saves.',
            steps: [
                'Open Spending › Statements by e-mail.',
                'Copy your Vera address and forward the bank e-mail with the statement attached to it.',
                'When the e-mail shows up in What arrived, check it and tap Save to spending.'
            ]
        },
        screen: { path: '/spending/inbox', pt: 'Extrato por e-mail', en: 'Statements by e-mail' },
        keywords: [
            'extrato por e-mail',
            'statements by e-mail',
            'encaminhar',
            'forward',
            'endereço da vera',
            'vera address',
            'fatura',
            'invoice',
            'e-mail',
            'email'
        ],
        synonyms: [
            'mandar extrato por email',
            'send statement by email',
            'encaminhar fatura',
            'forward invoice',
            'gmail encaminhar',
            'gmail forwarding',
            'código de confirmação do gmail'
        ]
    })
];
