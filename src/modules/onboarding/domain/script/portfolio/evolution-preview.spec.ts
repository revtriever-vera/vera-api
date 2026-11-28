import { describe, expect, it } from 'vitest';
import { evolutionPreviewMessage, EvolutionPreviewFacts } from './evolution-preview';

const FACTS: EvolutionPreviewFacts = {
    status: 'building',
    currency: 'BRL',
    firstMonth: '2019-11',
    contributionMinor: 8_240_000,
    operationCount: 214
};

describe('evolutionPreviewMessage', () => {
    it('com a configuração ligada, a fala leva o texto e o cartão evolutionPreview', () => {
        expect(evolutionPreviewMessage(FACTS, true)).toEqual({
            role: 'vera',
            text: 'Desde nov/2019 você fez 214 operações e aportou R$ 82.400,00. Estou montando a sua evolução mês a mês.',
            payload: {
                card: {
                    type: 'evolutionPreview',
                    firstMonth: '2019-11',
                    operationCount: 214,
                    contributionMinor: 8_240_000,
                    currency: 'BRL',
                    status: 'building',
                    href: '/portfolio/evolution'
                }
            }
        });
    });

    it('com a configuração desligada, a fala sai só com o texto', () => {
        expect(evolutionPreviewMessage(FACTS, false)?.payload).toEqual({});
    });

    it('sem aporte líquido positivo, o texto não fala em aporte', () => {
        const message: ReturnType<typeof evolutionPreviewMessage> = evolutionPreviewMessage(
            { ...FACTS, firstMonth: '2024-01', contributionMinor: -500, operationCount: 1 },
            false
        );

        expect(message?.text).toBe('Desde jan/2024 você fez 1 operação. Estou montando a sua evolução mês a mês.');
    });

    it('em dólar, o valor sai na moeda base', () => {
        expect(evolutionPreviewMessage({ ...FACTS, currency: 'USD', contributionMinor: 1_050 }, false)?.text).toContain('US$ 10,50');
    });

    it('sem nenhum aporte no histórico, não há fala', () => {
        expect(evolutionPreviewMessage({ ...FACTS, firstMonth: null, contributionMinor: 0 }, true)).toBeNull();
    });
});
