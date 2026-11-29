import { studyMaterial } from './study-material';
import { StudyMaterial } from './study.types';

const CHECKED_AT: string = '2026-11-28';
const BASE: string = 'https://www.bcb.gov.br/cidadaniafinanceira';

export const BCB_STUDY_MATERIALS: readonly StudyMaterial[] = [
    studyMaterial({
        id: 'bcb-caderno',
        source: 'bcb',
        url: 'https://www.bcb.gov.br/content/cidadaniafinanceira/documentos_cidadania/Cuidando_do_seu_dinheiro_Gestao_de_Financas_Pessoais/caderno_cidadania_financeira.pdf',
        format: 'pdf',
        theme: 'orcamento',
        triggers: ['spending_above_average'],
        checkedAt: CHECKED_AT,
        keywords: ['educação financeira', 'financial education', 'caderno', 'notebook', 'orçamento', 'budget'],
        synonyms: ['finanças pessoais', 'personal finance', 'começar', 'beginner', 'banco central'],
        pt: {
            title: 'Caderno de Educação Financeira (versão 2026, PDF)',
            summary: 'O caderno do Banco Central sobre orçamento, consumo, crédito e poupança, do básico ao planejamento.'
        },
        en: {
            title: 'Financial Education Notebook (2026 edition, PDF)',
            summary: 'The Central Bank notebook on budgeting, spending, credit and saving, from the basics to planning.'
        }
    }),
    studyMaterial({
        id: 'bcb-sufoco',
        source: 'bcb',
        url: `${BASE}/saindo-sufoco`,
        theme: 'dividas',
        triggers: ['cut_suggested'],
        checkedAt: CHECKED_AT,
        keywords: ['dívidas', 'debt', 'sufoco', 'tight spot', 'endividamento', 'aperto'],
        synonyms: ['conta atrasada', 'late bill', 'negociar dívida', 'renegociar', 'renegotiate'],
        pt: {
            title: 'Saindo do sufoco',
            summary: 'O que fazer quando a dívida apertou: listar o que deve, negociar e onde pedir ajuda.'
        },
        en: {
            title: 'Getting out of a tight spot',
            summary: 'What to do when debt gets tight: list what you owe, negotiate and know where to ask for help.'
        }
    }),
    studyMaterial({
        id: 'bcb-imprevistos',
        source: 'bcb',
        url: `${BASE}/lidando-imprevistos`,
        theme: 'reserva',
        checkedAt: CHECKED_AT,
        keywords: ['imprevistos', 'unexpected', 'reserva de emergência', 'emergency reserve', 'emergency fund'],
        synonyms: ['seguro', 'insurance', 'desemprego', 'unemployment', 'reserva'],
        pt: {
            title: 'Lidando com imprevistos',
            summary: 'Por que guardar uma reserva para imprevistos e como montá-la antes de investir para o longo prazo.'
        },
        en: {
            title: 'Dealing with the unexpected',
            summary: 'Why to keep a reserve for the unexpected and how to build it before investing for the long term.'
        }
    }),
    studyMaterial({
        id: 'bcb-sonhos',
        source: 'bcb',
        url: `${BASE}/realizando-sonhos`,
        theme: 'objetivos',
        triggers: ['goal_behind'],
        checkedAt: CHECKED_AT,
        keywords: ['sonhos', 'dreams', 'objetivos', 'goals', 'meta', 'juntar dinheiro'],
        synonyms: ['viagem', 'trip', 'comprar casa', 'buy a house', 'save money'],
        pt: {
            title: 'Realizando sonhos',
            summary: 'Transformar um sonho em meta: quanto custa, até quando e quanto guardar por mês.'
        },
        en: {
            title: 'Making dreams come true',
            summary: 'Turning a dream into a goal: how much it costs, by when and how much to save each month.'
        }
    }),
    studyMaterial({
        id: 'bcb-aposentadoria',
        source: 'bcb',
        url: `${BASE}/planejando-aposentadoria`,
        theme: 'objetivos',
        triggers: ['goal_behind'],
        checkedAt: CHECKED_AT,
        keywords: ['aposentadoria', 'retirement', 'previdência', 'pension', 'aposentar'],
        synonyms: ['retire', 'longo prazo', 'long term', 'inss', 'previdência privada'],
        pt: {
            title: 'Planejando a aposentadoria',
            summary: 'Quanto antes começar, menos é preciso guardar por mês. O BC explica como pensar a aposentadoria.'
        },
        en: {
            title: 'Planning retirement',
            summary: 'The sooner you start, the less you need to save each month. The Central Bank explains how to think about retirement.'
        }
    }),
    studyMaterial({
        id: 'bcb-investindo',
        source: 'bcb',
        url: `${BASE}/investindo-dinheiro`,
        theme: 'comecar',
        checkedAt: CHECKED_AT,
        keywords: ['investir', 'investing', 'investimento', 'investment', 'começar a investir', 'start investing'],
        synonyms: ['primeiro investimento', 'first investment', 'poupança', 'savings account', 'juros compostos'],
        pt: {
            title: 'Investindo seu dinheiro',
            summary: 'Orientações do Banco Central para quem vai investir: comparar opções, custos e garantias.'
        },
        en: {
            title: 'Investing your money',
            summary: 'Central Bank guidance for those about to invest: compare options, costs and guarantees.'
        }
    }),
    studyMaterial({
        id: 'bcb-familia',
        source: 'bcb',
        url: `${BASE}/organizando-vida-familia`,
        theme: 'orcamento',
        triggers: ['spending_above_average'],
        checkedAt: CHECKED_AT,
        keywords: ['família', 'family', 'orçamento familiar', 'family budget', 'casal'],
        synonyms: ['filhos', 'children', 'dividir contas', 'split bills', 'mesada'],
        pt: {
            title: 'Organizando a vida em família',
            summary: 'Orçamento da casa a dois ou com filhos: combinar gastos, dividir contas e decidir juntos.'
        },
        en: {
            title: 'Organizing family life',
            summary: 'The household budget as a couple or with children: agree on expenses, split bills and decide together.'
        }
    })
];
