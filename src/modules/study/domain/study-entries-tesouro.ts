import { studyMaterial } from './study-material';
import { StudyMaterial } from './study.types';

const CHECKED_AT: string = '2026-11-28';
const BASE: string = 'https://www.tesourodireto.com.br';

export const TESOURO_STUDY_MATERIALS: readonly StudyMaterial[] = [
    studyMaterial({
        id: 'td-ipca',
        source: 'tesouro_direto',
        url: `${BASE}/produtos/titulos/ipca-mais`,
        theme: 'vencimento',
        triggers: ['maturity_soon'],
        classKeys: ['rf_ipca'],
        checkedAt: CHECKED_AT,
        keywords: ['tesouro ipca', 'ipca+', 'ipca', 'inflação', 'inflation', 'tesouro ipca+'],
        synonyms: ['título atrelado à inflação', 'inflation-linked bond', 'vencimento', 'maturity', 'taxa contratada'],
        pt: {
            title: 'Tesouro IPCA+',
            summary:
                'O IPCA+ paga a inflação mais uma taxa fixa. A taxa contratada só é garantida para quem leva o título até o vencimento.'
        },
        en: {
            title: 'Tesouro IPCA+',
            summary:
                'IPCA+ pays inflation plus a fixed rate. The agreed rate is only guaranteed for those who hold the bond until maturity.'
        }
    }),
    studyMaterial({
        id: 'td-selic',
        source: 'tesouro_direto',
        url: `${BASE}/produtos/titulos/selic`,
        theme: 'reserva',
        classKeys: ['rf_pos'],
        checkedAt: CHECKED_AT,
        keywords: ['tesouro selic', 'selic', 'reserva de emergência', 'emergency reserve', 'pós-fixado'],
        synonyms: ['liquidez', 'liquidity', 'reserva', 'floating rate', 'oscila pouco'],
        pt: {
            title: 'Tesouro Selic',
            summary: 'O título que acompanha a Selic e oscila pouco, por isso costuma servir de reserva de emergência.'
        },
        en: {
            title: 'Tesouro Selic',
            summary: 'The bond that follows the Selic rate and swings little, which is why it often serves as an emergency reserve.'
        }
    }),
    studyMaterial({
        id: 'td-prefixado',
        source: 'tesouro_direto',
        url: `${BASE}/produtos/titulos/prefixado`,
        theme: 'tesouro',
        classKeys: ['rf_pre'],
        checkedAt: CHECKED_AT,
        keywords: ['tesouro prefixado', 'prefixado', 'fixed rate', 'taxa fixa', 'ltn'],
        synonyms: ['saber quanto vou receber', 'know how much', 'vencimento', 'maturity'],
        pt: {
            title: 'Tesouro Prefixado',
            summary: 'Você sabe no dia da compra quanto recebe no vencimento. Vender antes pode dar mais ou menos que isso.'
        },
        en: {
            title: 'Tesouro Prefixado (fixed rate)',
            summary: 'On the day you buy, you know how much you get at maturity. Selling earlier can pay more or less than that.'
        }
    }),
    studyMaterial({
        id: 'td-resgate-antecipado',
        source: 'tesouro_direto',
        url: `${BASE}/b/riscos-do-resgate-antecipado`,
        theme: 'vencimento',
        triggers: ['maturity_soon'],
        checkedAt: CHECKED_AT,
        keywords: ['resgate antecipado', 'early redemption', 'vender antes', 'sell before', 'marcação a mercado', 'mark to market'],
        synonyms: ['perder dinheiro no tesouro', 'lose money', 'preço do título', 'bond price', 'antes do vencimento'],
        pt: {
            title: 'Riscos do resgate antecipado',
            summary: 'Vender um título antes do vencimento sai pelo preço do dia, que pode ser menor que o da compra.'
        },
        en: {
            title: 'Risks of early redemption',
            summary: "Selling a bond before maturity goes at the day's price, which can be lower than the purchase price."
        }
    }),
    studyMaterial({
        id: 'td-rentabilidade-negativa',
        source: 'tesouro_direto',
        url: `${BASE}/b/rentabilidade-negativa-calma-entenda-`,
        theme: 'vencimento',
        triggers: ['maturity_soon'],
        checkedAt: CHECKED_AT,
        keywords: ['rentabilidade negativa', 'negative return', 'marcação a mercado', 'mark to market', 'tesouro caiu'],
        synonyms: ['título desvalorizou', 'bond fell', 'perdi dinheiro', 'lost money', 'preço do título', 'oscilação'],
        pt: {
            title: 'Rentabilidade negativa? Calma, entenda',
            summary: 'Por que o saldo de um título pode cair no meio do caminho (marcação a mercado) e voltar até o vencimento.'
        },
        en: {
            title: 'Negative return? Stay calm and understand it',
            summary: 'Why the balance of a bond can drop along the way (mark to market) and recover by maturity.'
        }
    }),
    studyMaterial({
        id: 'td-juros-semestrais',
        source: 'tesouro_direto',
        url: `${BASE}/b/o-que-sao-juros-semestrais-`,
        theme: 'tesouro',
        classKeys: ['rf_ipca'],
        checkedAt: CHECKED_AT,
        keywords: ['juros semestrais', 'semiannual interest', 'cupom', 'coupon', 'pagamento semestral'],
        synonyms: ['tesouro com juros', 'ntn-b', 'renda periódica', 'periodic income'],
        pt: {
            title: 'O que são juros semestrais?',
            summary: 'Alguns títulos pagam juros a cada seis meses em vez de tudo no fim. O que muda no imposto e no reinvestimento.'
        },
        en: {
            title: 'What is semiannual interest?',
            summary: 'Some bonds pay interest every six months instead of everything at the end. What changes in tax and reinvestment.'
        }
    }),
    studyMaterial({
        id: 'td-impostos',
        source: 'tesouro_direto',
        url: `${BASE}/b/impostos-e-taxas-no-tesouro-direto`,
        theme: 'impostos',
        checkedAt: CHECKED_AT,
        keywords: ['impostos', 'taxes', 'imposto de renda', 'income tax', 'taxa de custódia', 'custody fee'],
        synonyms: ['iof', 'tabela regressiva', 'quanto pago de imposto', 'tesouro direto', 'taxas'],
        pt: {
            title: 'Impostos e taxas no Tesouro Direto',
            summary: 'A tabela regressiva do imposto de renda, o IOF dos primeiros 30 dias e a taxa de custódia da B3.'
        },
        en: {
            title: 'Taxes and fees on Tesouro Direto',
            summary: 'The regressive income tax table, the IOF of the first 30 days and the B3 custody fee.'
        }
    })
];
