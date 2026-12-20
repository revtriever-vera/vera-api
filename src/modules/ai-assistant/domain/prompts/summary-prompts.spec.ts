import { describe, expect, it } from 'vitest';
import { AppLocale } from '../../../../shared/i18n/locale';
import { SummaryKind } from '../summary.types';
import { summarySystemPromptOf } from './summary-prompts';

const KINDS: SummaryKind[] = ['month', 'cuts', 'portfolio'];
const COMBINATIONS: [SummaryKind, AppLocale][] = KINDS.flatMap((kind: SummaryKind): [SummaryKind, AppLocale][] => [
    [kind, 'pt-BR'],
    [kind, 'en']
]);

describe('summarySystemPromptOf do Raio-X do mês', () => {
    it.each(['pt-BR', 'en'] as const)(
        'em %s deixa o ativo só pelo marcador, sem conselho, e termina em JSON válido',
        (locale: AppLocale) => {
            const prompt: string = summarySystemPromptOf('monthly_review', locale);
            const parsed: { paragraphs: string[] } = JSON.parse(prompt.split('\n').at(-1) ?? '') as { paragraphs: string[] };

            expect(prompt).toContain('[[ativo:');
            expect(prompt).toContain('[[cls:');
            expect(prompt).toContain('{"paragraphs"');
            expect(prompt).not.toContain('[[cat:');
            expect(parsed.paragraphs.length).toBeLessThanOrEqual(4);
        }
    );

    it.each(['pt-BR', 'en'] as const)('em %s proíbe o ano, que não está entre os números da entrada', (locale: AppLocale) => {
        expect(summarySystemPromptOf('monthly_review', locale)).toContain(
            locale === 'pt-BR' ? 'nunca escreva o ano' : 'never write the year'
        );
    });

    it('pede para não falar de rentabilidade quando ela não existe e não repetir o aviso fixo', () => {
        expect(summarySystemPromptOf('monthly_review', 'pt-BR')).toContain('se rentabilidade_pct for nulo, não fale de rentabilidade');
        expect(summarySystemPromptOf('monthly_review', 'pt-BR')).toContain('sem repetir o aviso');
    });
});

describe('summarySystemPromptOf', () => {
    it.each(COMBINATIONS)(
        '%s em %s traz a regra de marcadores, o limite de frases e o formato de saída',
        (kind: SummaryKind, locale: AppLocale) => {
            const prompt: string = summarySystemPromptOf(kind, locale);

            expect(prompt).toContain('[[cat:');
            expect(prompt).toContain('[[cls:');
            expect(prompt).toContain('{"paragraphs"');
            expect(prompt).toMatch(locale === 'pt-BR' ? /3 ou 4 frases/ : /3 or 4 sentences/);
            expect(prompt).toContain('280');
            expect(prompt).toContain('** **');
        }
    );

    it.each(COMBINATIONS)('o exemplo de %s em %s termina em JSON válido com 1 a 4 parágrafos', (kind: SummaryKind, locale: AppLocale) => {
        const example: string = summarySystemPromptOf(kind, locale).split('\n').at(-1) ?? '';
        const parsed: { paragraphs: string[] } = JSON.parse(example) as { paragraphs: string[] };

        expect(parsed.paragraphs.length).toBeGreaterThanOrEqual(1);
        expect(parsed.paragraphs.length).toBeLessThanOrEqual(4);
    });

    it.each(['pt-BR', 'en'] as const)(
        'a carteira em %s descreve a faixa sem dizer o que fazer e só fala de aporte quando ele existe',
        (locale: AppLocale) => {
            const prompt: string = summarySystemPromptOf('portfolio', locale);

            expect(prompt).not.toMatch(/precisa vender|need to sell|basta não aportar|hold off on contributing/);
            expect(prompt).toContain(locale === 'pt-BR' ? 'em torno da meta' : 'around the target');
            expect(prompt).toContain(locale === 'pt-BR' ? 'só se aporte_planejado existir' : 'only if aporte_planejado exists');
        }
    );

    it.each(['pt-BR', 'en'] as const)('o mês em %s pede uma ideia por frase, com entradas e saídas numa frase só', (locale: AppLocale) => {
        expect(summarySystemPromptOf('month', locale)).toContain(
            locale === 'pt-BR' ? 'sem mais nada na frase' : 'with nothing else in the sentence'
        );
    });

    it.each(['pt-BR', 'en'] as const)('os cortes em %s pedem um item por parágrafo e um destaque só no primeiro', (locale: AppLocale) => {
        const prompt: string = summarySystemPromptOf('cuts', locale);

        expect(prompt).toContain(
            locale === 'pt-BR' ? 'nunca junte dois itens no mesmo parágrafo' : 'never put two items in the same paragraph'
        );
        expect(prompt).toContain(
            locale === 'pt-BR' ? 'só o valor de falta_por_mes vai entre ** **' : 'only falta_por_mes goes between ** **'
        );
    });
});
