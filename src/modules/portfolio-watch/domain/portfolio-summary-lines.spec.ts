import { describe, expect, it } from 'vitest';
import {
    changesLine,
    contributionLine,
    contributionWindowOf,
    hasBuy,
    incomeLine,
    maturityLine,
    sumByCurrency
} from './portfolio-summary-lines';

describe('linhas de investimentos do resumo da semana', () => {
    it('proventos recebidos e previstos, com "cerca de" no previsto, em pt-BR e inglês', () => {
        const received: Map<string, number> = sumByCurrency([
            { currency: 'BRL', amountMinor: 20_000 },
            { currency: 'BRL', amountMinor: 1_240 }
        ]);
        const expected: Map<string, number> = new Map([['BRL', 8_420]]);

        expect(incomeLine('pt-BR', received, expected)).toEqual({
            text: 'Proventos: R$ 212,40 recebidos na semana passada. Nesta semana, cerca de R$ 84,20.',
            path: '/portfolio/assets'
        });
        expect(incomeLine('pt-BR', new Map(), expected)?.text).toBe('Proventos: nesta semana, cerca de R$ 84,20.');
        expect(incomeLine('en', received, new Map())?.text).toBe('Income: R$212.40 received last week.');
        expect(incomeLine('pt-BR', new Map(), new Map([['BRL', 0]]))).toBeNull();
    });

    it('o vencimento mais próximo, com o valor estimado e "e mais N"', () => {
        expect(
            maturityLine('pt-BR', { name: 'Tesouro IPCA+ 2029', date: '2026-12-28', amountMinor: 1_240_000, currency: 'BRL', others: 0 })
                ?.text
        ).toBe('Vence em até 30 dias: Tesouro IPCA+ 2029 (28/12), cerca de R$ 12.400,00.');
        expect(maturityLine('pt-BR', { name: 'CDB X', date: '2026-12-10', amountMinor: null, currency: 'BRL', others: 2 })?.text).toBe(
            'Vence em até 30 dias: CDB X (10/12). E mais 2.'
        );
        expect(maturityLine('pt-BR', null)).toBeNull();
    });

    it('o aporte só entra a partir do dia 20, olhando os 3 meses anteriores', () => {
        expect(contributionWindowOf('2026-11-16')).toBeNull();
        expect(contributionWindowOf('2026-11-23')).toEqual({
            monthStart: '2026-11-01',
            lookbackStart: '2026-08-01',
            lookbackEnd: '2026-10-31'
        });
        expect(contributionWindowOf('2027-01-25')?.lookbackStart).toBe('2026-10-01');
        expect(hasBuy([{ kind: 'income' }, { kind: 'buy' }])).toBe(true);
        expect(hasBuy([{ kind: 'sell' }])).toBe(false);
        expect(contributionLine('pt-BR', '2026-11-23').text).toBe('Você ainda não aportou em novembro.');
        expect(contributionLine('en', '2026-11-23').text).toBe('You have not contributed in November yet.');
    });

    it('até dois títulos do que mudou, com link para a tela', () => {
        expect(
            changesLine('pt-BR', [
                { symbol: 'ITUB4', title: 'Fato relevante' },
                { symbol: 'PETR4', title: 'Comunicado ao mercado' }
            ])
        ).toEqual({ text: 'Mudou na carteira: ITUB4: Fato relevante; PETR4: Comunicado ao mercado.', path: '/portfolio/changes' });
        expect(changesLine('pt-BR', [])).toBeNull();
    });
});
