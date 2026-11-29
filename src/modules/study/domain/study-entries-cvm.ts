import { studyMaterial } from './study-material';
import { StudyMaterial } from './study.types';

const CHECKED_AT: string = '2026-11-28';
const BASE: string = 'https://www.gov.br/investidor/pt-br';

export const CVM_STUDY_MATERIALS: readonly StudyMaterial[] = [
    studyMaterial({
        id: 'cvm-organize',
        source: 'cvm',
        url: `${BASE}/investir/antes-de-investir/organize-a-sua-vida-financeira`,
        theme: 'orcamento',
        triggers: ['spending_above_average'],
        checkedAt: CHECKED_AT,
        keywords: ['organizar finanças', 'organize finances', 'vida financeira', 'financial life', 'orçamento', 'budget'],
        synonyms: ['controle de gastos', 'spending control', 'anotar gastos', 'track spending'],
        pt: {
            title: 'Organize a sua vida financeira',
            summary: 'Anote o que entra e o que sai antes de investir. A CVM mostra por onde começar a organizar as contas.'
        },
        en: {
            title: 'Organize your financial life',
            summary: 'Write down what comes in and what goes out before investing. The CVM shows where to start organizing your accounts.'
        }
    }),
    studyMaterial({
        id: 'cvm-objetivos',
        source: 'cvm',
        url: `${BASE}/investir/antes-de-investir/defina-seus-objetivos`,
        theme: 'objetivos',
        triggers: ['goal_behind'],
        checkedAt: CHECKED_AT,
        keywords: ['objetivos', 'goals', 'objetivo financeiro', 'financial goal', 'metas'],
        synonyms: ['prazo', 'deadline', 'planejar', 'plan', 'curto prazo', 'longo prazo'],
        pt: {
            title: 'Defina seus objetivos',
            summary: 'Cada objetivo tem prazo e valor. O prazo decide em que tipo de investimento faz sentido guardar.'
        },
        en: {
            title: 'Set your goals',
            summary: 'Every goal has a deadline and an amount. The deadline decides which kind of investment makes sense for the savings.'
        }
    }),
    studyMaterial({
        id: 'cvm-caracteristicas',
        source: 'cvm',
        url: `${BASE}/investir/antes-de-investir/entenda-as-caracteristicas-dos-investimentos`,
        theme: 'comecar',
        checkedAt: CHECKED_AT,
        keywords: [
            'características dos investimentos',
            'investment features',
            'risco',
            'risk',
            'liquidez',
            'liquidity',
            'rentabilidade',
            'return'
        ],
        synonyms: ['como escolher investimento', 'choose an investment', 'começar a investir', 'start investing'],
        pt: {
            title: 'Entenda as características dos investimentos',
            summary: 'Retorno, risco e liquidez: as três perguntas para fazer a qualquer investimento antes de olhar a sigla.'
        },
        en: {
            title: 'Understand the features of investments',
            summary: 'Return, risk and liquidity: the three questions to ask about any investment before looking at its acronym.'
        }
    }),
    studyMaterial({
        id: 'cvm-perfil',
        source: 'cvm',
        url: `${BASE}/investir/antes-de-investir/respeite-o-seu-perfil-de-investidor`,
        theme: 'carteira_alvo',
        triggers: ['target_deviation'],
        checkedAt: CHECKED_AT,
        keywords: ['perfil de investidor', 'investor profile', 'suitability', 'conservador', 'moderado', 'arrojado'],
        synonyms: ['tolerância a risco', 'risk tolerance', 'conservative', 'aggressive'],
        pt: {
            title: 'Respeite o seu perfil de investidor',
            summary: 'O quanto você aguenta de oscilação deve guiar a divisão da carteira, e não o que rendeu mais no último mês.'
        },
        en: {
            title: 'Respect your investor profile',
            summary: 'How much swing you can stand should guide how the portfolio is split, not what paid the most last month.'
        }
    }),
    studyMaterial({
        id: 'cvm-titulos-bancarios',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/titulos-bancarios`,
        theme: 'fgc',
        triggers: ['fgc_over_limit'],
        classKeys: ['rf_pos'],
        checkedAt: CHECKED_AT,
        keywords: ['títulos bancários', 'bank securities', 'cdb', 'lci', 'lca', 'fgc'],
        synonyms: ['letra de crédito', 'renda fixa', 'fixed income', 'banco', 'bank'],
        pt: {
            title: 'Títulos bancários',
            summary: 'Como funcionam CDB, LCI, LCA e letras financeiras, e quais deles têm a garantia do FGC.'
        },
        en: {
            title: 'Bank securities',
            summary: 'How CDBs, LCIs, LCAs and financial bills work, and which of them carry the FGC guarantee.'
        }
    }),
    studyMaterial({
        id: 'cvm-titulos-publicos',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/titulos-publicos`,
        theme: 'tesouro',
        classKeys: ['rf_ipca', 'rf_pre'],
        checkedAt: CHECKED_AT,
        keywords: ['títulos públicos', 'government bonds', 'tesouro direto', 'treasury', 'tesouro nacional'],
        synonyms: ['tesouro', 'selic', 'ipca', 'prefixado', 'renda fixa'],
        pt: {
            title: 'Títulos públicos',
            summary: 'O que são os títulos do Tesouro, quem paga e como o preço muda até o vencimento.'
        },
        en: {
            title: 'Government bonds',
            summary: 'What Treasury bonds are, who pays them and how the price changes until maturity.'
        }
    }),
    studyMaterial({
        id: 'cvm-fii',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/fundos-de-investimentos-imobiliarios-fii`,
        theme: 'fiis',
        triggers: ['class_concentration'],
        classKeys: ['fii'],
        checkedAt: CHECKED_AT,
        keywords: ['fii', 'fiis', 'fundo imobiliário', 'fundos de investimento imobiliário', 'real estate fund'],
        synonyms: ['imóveis', 'property', 'rendimento', 'aluguel', 'rent', 'reit'],
        pt: {
            title: 'Fundos de Investimentos Imobiliários (FII)',
            summary: 'O que um FII tem por dentro, como paga rendimentos e quais riscos ficam com o cotista.'
        },
        en: {
            title: 'Real estate investment funds (FII)',
            summary: 'What an FII holds inside, how it pays income and which risks stay with the unit holder.'
        }
    }),
    studyMaterial({
        id: 'cvm-acoes',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/acoes`,
        theme: 'acoes',
        triggers: ['class_concentration'],
        classKeys: ['acoes_br'],
        checkedAt: CHECKED_AT,
        keywords: ['ações', 'ação', 'stocks', 'stock', 'bolsa', 'stock market'],
        synonyms: ['dividendos', 'dividends', 'empresa', 'company', 'shares', 'b3'],
        pt: {
            title: 'Ações',
            summary: 'Ao comprar uma ação você vira sócio da empresa. A CVM explica direitos, riscos e como a negociação funciona.'
        },
        en: {
            title: 'Stocks',
            summary: 'Buying a share makes you a partner in the company. The CVM explains rights, risks and how trading works.'
        }
    }),
    studyMaterial({
        id: 'cvm-etfs',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/etfs`,
        theme: 'diversificacao',
        triggers: ['issuer_concentration'],
        checkedAt: CHECKED_AT,
        keywords: ['etf', 'etfs', 'fundo de índice', 'index fund', 'índice'],
        synonyms: ['ibovespa', 'bova11', 'diversificar', 'diversify', 'passivo'],
        pt: {
            title: 'Fundos de Índice (ETFs)',
            summary: 'Um ETF segue um índice e reúne muitas empresas numa cota só, um jeito de não depender de poucos emissores.'
        },
        en: {
            title: 'Index funds (ETFs)',
            summary: 'An ETF tracks an index and gathers many companies in a single unit, a way of not depending on a few issuers.'
        }
    }),
    studyMaterial({
        id: 'cvm-fundos',
        source: 'cvm',
        url: `${BASE}/investir/tipos-de-investimentos/fundos-de-investimentos`,
        theme: 'fundos',
        checkedAt: CHECKED_AT,
        keywords: ['fundos de investimento', 'investment funds', 'fundo', 'fund', 'cota', 'gestor'],
        synonyms: ['taxa de administração', 'management fee', 'come-cotas', 'multimercado'],
        pt: {
            title: 'Fundos de investimento',
            summary: 'Como um fundo junta o dinheiro de muitos cotistas, quem decide onde aplicar e quais taxas ele cobra.'
        },
        en: {
            title: 'Investment funds',
            summary: 'How a fund pools the money of many unit holders, who decides where to invest it and which fees it charges.'
        }
    }),
    studyMaterial({
        id: 'cvm-evitando-problemas',
        source: 'cvm',
        url: `${BASE}/investir/cuidados-ao-investir/evitando-problemas`,
        theme: 'golpes',
        checkedAt: CHECKED_AT,
        keywords: ['golpe', 'golpes', 'fraude', 'fraud', 'scam', 'pirâmide'],
        synonyms: ['promessa de retorno', 'too good to be true', 'pyramid scheme', 'cuidado', 'denunciar'],
        pt: {
            title: 'Evitando problemas',
            summary: 'Promessa de retorno alto e garantido é sinal de golpe. A CVM lista o que conferir antes de entregar dinheiro.'
        },
        en: {
            title: 'Avoiding problems',
            summary: 'A promise of high, guaranteed returns is a sign of fraud. The CVM lists what to check before handing over money.'
        }
    }),
    studyMaterial({
        id: 'cvm-controle-financeiro',
        source: 'cvm',
        url: `${BASE}/educacional/programa-bem-estar-financeiro/programa-bem-estar-financeiro-arquivos/apostila-03.pdf/@@display-file/file`,
        format: 'pdf',
        theme: 'orcamento',
        triggers: ['spending_above_average'],
        checkedAt: CHECKED_AT,
        keywords: ['controle financeiro', 'financial control', 'orçamento', 'budget', 'gastos'],
        synonyms: ['planilha', 'spreadsheet', 'anotar gastos', 'track spending', 'bem-estar financeiro'],
        pt: {
            title: 'Controle financeiro (Bem-Estar Financeiro, módulo 3, 2018, PDF)',
            summary: 'Apostila da CVM sobre registrar, analisar e planejar a renda e os gastos da casa todo mês.'
        },
        en: {
            title: 'Financial control (Financial Well-Being, module 3, 2018, PDF)',
            summary: 'A CVM handbook on recording, reviewing and planning household income and expenses every month.'
        }
    }),
    studyMaterial({
        id: 'cvm-credito',
        source: 'cvm',
        url: `${BASE}/educacional/programa-bem-estar-financeiro/programa-bem-estar-financeiro-arquivos/apostila-02.pdf/@@display-file/file`,
        format: 'pdf',
        theme: 'dividas',
        triggers: ['cut_suggested'],
        checkedAt: CHECKED_AT,
        keywords: ['crédito', 'credit', 'endividamento', 'debt', 'empréstimo', 'loan'],
        synonyms: ['juros', 'interest', 'cartão de crédito', 'credit card', 'cheque especial', 'overdraft'],
        pt: {
            title: 'Crédito e endividamento (Bem-Estar Financeiro, módulo 2, 2018, PDF)',
            summary: 'Quando o crédito ajuda e quando vira dívida cara, com o custo de cada tipo de empréstimo.'
        },
        en: {
            title: 'Credit and debt (Financial Well-Being, module 2, 2018, PDF)',
            summary: 'When credit helps and when it turns into expensive debt, with the cost of each kind of loan.'
        }
    }),
    studyMaterial({
        id: 'cvm-alerta-cripto',
        source: 'cvm',
        url: `${BASE}/educacional/publicacoes-educacionais/alertas/alerta_cvm_criptoativos_10052018.pdf/@@display-file/file`,
        format: 'pdf',
        theme: 'cripto',
        triggers: ['class_concentration'],
        classKeys: ['cripto'],
        checkedAt: CHECKED_AT,
        keywords: ['cripto', 'criptomoeda', 'criptomoedas', 'crypto', 'bitcoin', 'criptoativos'],
        synonyms: ['ethereum', 'blockchain', 'moeda digital', 'digital currency', 'golpe com cripto'],
        pt: {
            title: 'Criptoativos, Série Alertas (2018, PDF)',
            summary:
                'O alerta da CVM sobre os riscos de criptoativos: preço que oscila muito, plataforma fora do país e ofertas irregulares.'
        },
        en: {
            title: 'Crypto assets, Alerts series (2018, PDF)',
            summary: 'The CVM alert on the risks of crypto assets: prices that swing a lot, platforms based abroad and irregular offers.'
        }
    })
];
