import { AppLocale } from '../../../../shared/i18n/locale';
import { summaryPromptOf } from './summary-rules.prompt';

const TASK: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Tarefa: resumo do mês. Explique o que mudou no mês e por quê, em 3 ou 4 frases curtas, cada frase num parágrafo próprio e com uma ideia só, nesta ordem: ' +
        '(1) quanto entrou e quanto saiu (renda, gastos), sem mais nada na frase; sem renda, diga quanto saiu e que não entrou renda no mês; ' +
        '(2) quanto sobrou e a taxa de poupança frente à meta (guardado, taxa_poupanca, meta_economia_pct); se guardado for negativo, diga que faltaram esse valor, sem o sinal de menos; sem renda, diga só que não dá para calcular a taxa de poupança; ' +
        '(3) os gastos flexíveis que mais subiram sobre a média de 3 meses (gastos_por_categoria com tipo flexivel e variacao_pct); sem gasto flexível, diga só que todos os gastos do mês foram fixos; ' +
        '(4) os gastos fixos e a parte da renda que ocupam (fixos); se sem_categoria.total for maior que fixos.total, fale no lugar deles do que ficou sem categoria, com o total e o número de transações. ' +
        'Se parcial for verdadeiro, diga "o mês ainda não acabou" dentro da primeira frase. Nunca passe de 4 frases nem junte dois itens numa frase.',
    en:
        'Task: month summary. Explain what changed in the month and why, in 3 or 4 short sentences, each sentence in its own paragraph and with a single idea, in this order: ' +
        '(1) how much came in and how much went out (renda, gastos), with nothing else in the sentence; with no income, say how much went out and that no income came in this month; ' +
        '(2) how much was left and the savings rate against the goal (guardado, taxa_poupanca, meta_economia_pct); if guardado is negative, say that amount was missing, without the minus sign; with no income, say only that the savings rate cannot be calculated; ' +
        '(3) the flexible spending that rose most over the 3-month average (gastos_por_categoria with tipo flexivel and variacao_pct); with no flexible spending, say only that all of the month spending was fixed; ' +
        '(4) fixed spending and the share of income it takes (fixos); if sem_categoria.total is larger than fixos.total, talk instead about what is still uncategorized, with the total and the number of transactions. ' +
        'If parcial is true, say "the month is not over yet" inside the first sentence. Never go past 4 sentences and never join two items in one sentence.'
};

const EXAMPLE: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Exemplo de saída:\n{"paragraphs":["Entraram **R$28.000** e saíram R$22.400.",' +
        '"Você guardou R$5.600, 20% da renda, abaixo da meta de 25%.",' +
        '"O que mais subiu foi [[cat:delivery]] (+38% sobre a sua média) e [[cat:lazer]] (+21%).",' +
        '"Os fixos ([[cat:moradia]], [[cat:saude]]) somam **R$11.200**, 40% da renda."]}',
    en:
        'Example output:\n{"paragraphs":["**R$28,000** came in and R$22,400 went out.",' +
        '"You saved R$5,600, 20% of income, below your 25% goal.",' +
        '"What rose most was [[cat:delivery]] (+38% over your average) and [[cat:lazer]] (+21%).",' +
        '"Fixed costs ([[cat:moradia]], [[cat:saude]]) add up to **R$11,200**, 40% of income."]}'
};

export function summaryMonthPrompt(locale: AppLocale): string {
    return summaryPromptOf(locale, TASK[locale], EXAMPLE);
}
