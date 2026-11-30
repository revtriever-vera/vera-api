import { studyMaterial } from './study-material';
import { StudyMaterial } from './study.types';

const CHECKED_AT: string = '2026-11-28';
const BASE: string = 'https://borainvestir.b3.com.br';
const IMAGES: string = 'https://cdn.borainvestir.b3.com.br';

export const B3_STUDY_MATERIALS: readonly StudyMaterial[] = [
    studyMaterial({
        id: 'b3-fiis',
        source: 'b3',
        url: `${BASE}/tipos-de-investimentos/o-que-sao-fiis-veja-como-investir-no-setor-de-imoveis/`,
        imageUrl: `${IMAGES}/borainvestir/2022/07/28163214/fundos-imobiliarios-investindo-no-setor-de-imoveis-fii-.jpg`,
        theme: 'fiis',
        triggers: ['class_concentration'],
        classKeys: ['fii'],
        checkedAt: CHECKED_AT,
        keywords: ['fii', 'fiis', 'fundo imobiliário', 'fundos imobiliários', 'real estate fund', 'tijolo', 'papel', 'cota'],
        synonyms: ['rendimento mensal', 'monthly income', 'imóveis', 'property funds', 'reit'],
        pt: {
            title: 'O que são FIIs',
            summary: 'Fundos de tijolo e de papel, rendimento mensal e o que olhar antes de comprar a cota.'
        },
        en: {
            title: 'What FIIs are',
            summary: 'Property funds and paper funds, monthly income and what to look at before buying a unit.'
        }
    }),
    studyMaterial({
        id: 'b3-diversificar',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/investir-melhor/voce-esta-diversificando-ou-apenas-pulverizando-seus-investimentos/`,
        imageUrl: `${IMAGES}/2023/05/10161249/ovos.jpg`,
        theme: 'diversificacao',
        triggers: ['issuer_concentration', 'class_concentration'],
        checkedAt: CHECKED_AT,
        keywords: ['diversificação', 'diversificar', 'diversification', 'diversify', 'pulverização', 'concentração'],
        synonyms: ['concentration', 'muitos ativos', 'many assets', 'um só emissor', 'single issuer'],
        pt: {
            title: 'Diversificação ou pulverização?',
            summary: 'Ter muitos ativos não basta: diversificar é não depender de um só emissor, setor ou tipo de risco.'
        },
        en: {
            title: 'Diversifying or just scattering?',
            summary: 'Owning many assets is not enough: diversifying means not depending on a single issuer, sector or kind of risk.'
        }
    }),
    studyMaterial({
        id: 'b3-rebalanceamento',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/investir-melhor/o-que-e-rebalanceamento-da-carteira-e-como-fazer/`,
        imageUrl: `${IMAGES}/2022/09/12181917/266_investindo-melhor-analisando-balanco-de-empresas-1.jpeg`,
        theme: 'carteira_alvo',
        triggers: ['target_deviation'],
        checkedAt: CHECKED_AT,
        keywords: ['rebalanceamento', 'rebalancear', 'rebalancing', 'rebalance', 'carteira-alvo', 'meta da carteira'],
        synonyms: ['target portfolio', 'fora da meta', 'off target', 'desvio', 'deviation'],
        pt: {
            title: 'O que é rebalanceamento da carteira e como fazer',
            summary: 'Quando uma classe cresce além da meta, o aporte vai para as que ficaram para trás. Como e quando fazer.'
        },
        en: {
            title: 'What portfolio rebalancing is and how to do it',
            summary: 'When a class grows past its target, new contributions go to the ones left behind. How and when to do it.'
        }
    }),
    studyMaterial({
        id: 'b3-fgc',
        source: 'b3',
        url: `${BASE}/glossario/fundo-garantidor-de-credito-fgc/`,
        theme: 'fgc',
        triggers: ['fgc_over_limit'],
        checkedAt: CHECKED_AT,
        keywords: ['fgc', 'fundo garantidor', 'garantia', 'guarantee', 'credit guarantee fund', 'limite do fgc'],
        synonyms: [
            'o que é o fgc',
            'what is the fgc',
            'fundo garantidor de créditos',
            '250 mil',
            'banco quebrar',
            'bank fails',
            'cobertura',
            'coverage'
        ],
        pt: {
            title: 'Fundo Garantidor de Créditos (FGC)',
            summary: 'O que o FGC cobre, o limite por CPF e por conglomerado e o que fica de fora.'
        },
        en: {
            title: 'Credit Guarantee Fund (FGC)',
            summary: 'What the FGC covers, the limit per taxpayer and per banking group, and what is left out.'
        }
    }),
    studyMaterial({
        id: 'b3-fgc-escolha',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/investir-melhor/cobertura-do-fgc-nao-deve-determinar-escolha-do-investimento-diz-diretor-do-fundo/`,
        imageUrl: `${IMAGES}/2023/08/14111820/daniel-lima-fgc.jpg`,
        theme: 'fgc',
        triggers: ['fgc_over_limit'],
        checkedAt: CHECKED_AT,
        keywords: ['fgc', 'cobertura do fgc', 'fgc coverage', 'escolha do investimento', 'risco do banco'],
        synonyms: ['garantia', 'guarantee', 'bank risk', 'escolher cdb', 'choose cdb'],
        pt: {
            title: 'Cobertura do FGC não deve determinar a escolha do investimento',
            summary: 'A garantia é uma proteção, não um motivo para escolher um banco. A conversa com um diretor do FGC.'
        },
        en: {
            title: 'FGC coverage should not decide the choice of investment',
            summary: 'The guarantee is a protection, not a reason to pick a bank. The interview with an FGC director.'
        }
    }),
    studyMaterial({
        id: 'b3-reserva',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/investir-melhor/reserva-de-emergencia-o-que-e-e-como-montar-a-sua/`,
        imageUrl: `${IMAGES}/2022/11/07121609/Reserva_de_emergencia.jpg`,
        theme: 'reserva',
        checkedAt: CHECKED_AT,
        keywords: ['reserva de emergência', 'emergency reserve', 'emergency fund', 'reserva', 'colchão'],
        synonyms: ['imprevisto', 'unexpected', 'quanto guardar', 'how much to save', 'liquidez', 'liquidity'],
        pt: {
            title: 'Reserva de emergência: o que é e como montar',
            summary: 'Quantos meses de gasto guardar e em que tipo de aplicação, para sacar no dia em que precisar.'
        },
        en: {
            title: 'Emergency reserve: what it is and how to build one',
            summary: 'How many months of expenses to keep and in which kind of investment, to withdraw on the day you need it.'
        }
    }),
    studyMaterial({
        id: 'b3-vender-antes',
        source: 'b3',
        url: `${BASE}/tipos-de-investimentos/renda-fixa/tesouro-direto/posso-vender-titulo-do-tesouro-nacional-antes-do-vencimento/`,
        imageUrl: `${IMAGES}/borainvestir/2022/08/19173014/133_vender-titulo-do-tesouro-direto-antes-do-vencimento.jpg`,
        theme: 'vencimento',
        triggers: ['maturity_soon'],
        checkedAt: CHECKED_AT,
        keywords: ['vender antes', 'sell before', 'antes do vencimento', 'before maturity', 'marcação a mercado', 'mark to market'],
        synonyms: ['resgatar antes', 'early redemption', 'vencimento', 'maturity', 'tesouro'],
        pt: {
            title: 'Posso vender título do Tesouro antes do vencimento?',
            summary: 'Pode, e o Tesouro recompra todo dia. O que acontece com a taxa e o imposto quando você vende antes.'
        },
        en: {
            title: 'Can I sell a Treasury bond before maturity?',
            summary: 'Yes, and the Treasury buys it back every day. What happens to the rate and the tax when you sell early.'
        }
    }),
    studyMaterial({
        id: 'b3-orcamento',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/organizar-as-contas/como-fazer-um-orcamento-mensal-e-nao-dever-nunca-mais/`,
        imageUrl: `${IMAGES}/2022/09/23145308/economizar-dinheiro-e-se-livrando-das-dividas-1.jpeg`,
        theme: 'orcamento',
        triggers: ['spending_above_average'],
        checkedAt: CHECKED_AT,
        keywords: ['orçamento', 'budget', 'orçamento mensal', 'monthly budget', 'controlar gastos'],
        synonyms: ['planilha', 'spreadsheet', 'gastar menos', 'spend less', 'despesas', 'expenses'],
        pt: {
            title: 'Orçamento mensal: como fazer',
            summary: 'Passo a passo para montar o orçamento do mês e separar gasto fixo de gasto que dá para ajustar.'
        },
        en: {
            title: 'Monthly budget: how to make one',
            summary: 'Step by step to build the monthly budget and tell fixed expenses apart from the ones you can adjust.'
        }
    }),
    studyMaterial({
        id: 'b3-cdb',
        source: 'b3',
        url: `${BASE}/tipos-de-investimentos/cdb-guia-completo-sobre-esse-investimento/`,
        imageUrl: `${IMAGES}/borainvestir/2022/07/19183727/cdb.jpg`,
        theme: 'renda_fixa',
        classKeys: ['rf_pos'],
        checkedAt: CHECKED_AT,
        keywords: ['cdb', 'certificado de depósito bancário', 'certificate of deposit', 'renda fixa', 'fixed income'],
        synonyms: ['liquidez diária', 'daily liquidity', 'cdi', 'banco', 'bank'],
        pt: {
            title: 'CDB: guia completo',
            summary: 'Como o CDB rende, o que é liquidez diária, o imposto e onde o FGC entra.'
        },
        en: {
            title: 'CDB: complete guide',
            summary: 'How a CDB earns, what daily liquidity means, the tax and where the FGC comes in.'
        }
    }),
    studyMaterial({
        id: 'b3-dividas',
        source: 'b3',
        url: `${BASE}/objetivos-financeiros/organizar-as-contas/aprenda-os-onze-passos-para-se-livrar-das-dividas/`,
        imageUrl: `${IMAGES}/2022/09/23094551/economizar-dinheiro-e-se-livrando-das-dividas.jpeg`,
        theme: 'dividas',
        triggers: ['cut_suggested'],
        checkedAt: CHECKED_AT,
        keywords: ['dívida', 'dívidas', 'debt', 'endividamento', 'sair das dívidas', 'get out of debt'],
        synonyms: ['juros do cartão', 'card interest', 'negociar', 'negotiate', 'nome sujo'],
        pt: {
            title: '11 passos para se livrar das dívidas',
            summary: 'Da lista do que você deve até a renegociação, em ordem, começando pelos juros mais altos.'
        },
        en: {
            title: '11 steps to get rid of debt',
            summary: 'From the list of what you owe to renegotiation, in order, starting with the highest interest.'
        }
    })
];
