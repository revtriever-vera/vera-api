import { AppLocale } from '../../../../shared/i18n/locale';
import { summaryPromptOf } from './summary-rules.prompt';

const TASK: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Tarefa: resumo da carteira. Diga o que está fora da meta, sem dizer o que fazer com cada classe: (1) o total e a exposição ao dólar (total, exposicao_dolar_pct); ' +
        '(2) em uma só frase curta, as classes fora da faixa (carteira_pct com situacao, atual, meta), citando as classes de maior desvio, no máximo três, com "atual contra meta" entre parênteses e sem repetir o verbo para cada uma; havendo mais de três fora da faixa, feche a frase com "e mais N classes fora da meta", com N por extenso; com todas dentro, diga que todas estão dentro da faixa de tolerancia_pp em torno da meta; ' +
        '(3) havendo classe fora e classe dentro, a frase "As demais classes estão dentro da faixa de [tolerancia_pp] em torno da meta.", ou "A outra classe está dentro..." se só uma estiver dentro; havendo só classes fora, a frase "A faixa de tolerância é de [tolerancia_pp] em torno da meta."; ' +
        '(4) só se aporte_planejado existir, termine com a frase do aporte: "Com [total] de aporte, a sugestão é ..." citando as classes de por_classe. Sem aporte_planejado, não fale de aporte. ' +
        'Nunca diga para vender, comprar, manter ou parar de aportar numa classe.',
    en:
        'Task: portfolio summary. Say what is off target, without saying what to do with each class: (1) the total and the dollar exposure (total, exposicao_dolar_pct); ' +
        '(2) in a single short sentence, the classes off the band (carteira_pct with situacao, atual, meta), naming the classes with the largest gap, at most three, with "current against target" in parentheses and without repeating the verb for each one; with more than three off the band, close the sentence with "and N more classes off target", with N in words; with all of them inside, say they are all within the tolerancia_pp band around the target; ' +
        '(3) with some classes off and some inside, the sentence "The other classes are within the [tolerancia_pp] band around the target.", or "The other class is within..." if only one is inside; with only classes off, the sentence "The tolerance band is [tolerancia_pp] around the target."; ' +
        '(4) only if aporte_planejado exists, end with the contribution sentence: "With [total] to contribute, the suggestion is ..." naming the classes in por_classe. Without aporte_planejado, say nothing about a contribution. ' +
        'Never say to sell, buy, keep or stop contributing to a class.'
};

const EXAMPLE: Readonly<Record<AppLocale, string>> = {
    'pt-BR':
        'Exemplo de saída:\n{"paragraphs":["Sua carteira soma **R$412.000**, com 18% em dólar.",' +
        '"[[cls:renda_fixa]] está abaixo da meta (22% contra 30%) e [[cls:acoes_br]] está acima (38% contra 30%).",' +
        '"As demais classes estão dentro da faixa de 5 pp em torno da meta.",' +
        '"Com **R$5.000** de aporte, a sugestão é R$5.000 em [[cls:renda_fixa]]."]}',
    en:
        'Example output:\n{"paragraphs":["Your portfolio adds up to **R$412,000**, with 18% in dollars.",' +
        '"[[cls:renda_fixa]] is below target (22% against 30%) and [[cls:acoes_br]] is above (38% against 30%).",' +
        '"The other classes are within the 5 pp band around the target.",' +
        '"With **R$5,000** to contribute, the suggestion is R$5,000 in [[cls:renda_fixa]]."]}'
};

export function summaryPortfolioPrompt(locale: AppLocale): string {
    return summaryPromptOf(locale, TASK[locale], EXAMPLE);
}
