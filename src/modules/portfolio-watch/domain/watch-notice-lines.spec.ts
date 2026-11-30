import { describe, expect, it } from 'vitest';
import { assemblySoonLine, exDateTomorrowLine, maturitySoonLine, paymentTodayLine } from './watch-notice-lines';

const PAYMENT: Record<string, string> = {
    name: 'ITUB4',
    date: '2026-12-01',
    days: '0',
    paymentDate: '2026-12-01',
    amountPerUnit: '0.842',
    amountForAccountMinor: '8420',
    currency: 'BRL'
};

describe('linhas dos avisos da agenda da carteira', () => {
    it('o provento de hoje diz o valor para a conta, e sem valor sai sem ele', () => {
        expect(paymentTodayLine(PAYMENT, 'pt-BR')).toEqual({
            text: 'Hoje cai o provento de ITUB4: cerca de R$ 84,20 para você.',
            path: '/portfolio/assets'
        });
        expect(paymentTodayLine({ ...PAYMENT, amountForAccountMinor: '' }, 'pt-BR').text).toBe('Hoje cai o provento de ITUB4.');
        expect(paymentTodayLine(PAYMENT, 'en').text).toBe('ITUB4 income is paid today: about R$84.20 for you.');
    });

    it('o vencimento diz os dias, a data e o valor estimado', () => {
        const data: Record<string, string> = {
            name: 'Tesouro IPCA+ 2029',
            date: '2026-12-28',
            days: '30',
            amountForAccountMinor: '1240000',
            currency: 'BRL'
        };

        expect(maturitySoonLine(data, 'pt-BR').text).toBe('Tesouro IPCA+ 2029 vence em 30 dias, em 28/12/2026: cerca de R$ 12.400,00.');
        expect(maturitySoonLine({ ...data, days: '1', amountForAccountMinor: '' }, 'pt-BR').text).toBe(
            'Tesouro IPCA+ 2029 vence amanhã, em 28/12/2026.'
        );
        expect(maturitySoonLine({ ...data, days: '0' }, 'en').text).toBe(
            'Tesouro IPCA+ 2029 matures today, on Dec 28, 2026: about R$12,400.00.'
        );
    });

    it('a data-com e a assembleia mantêm o texto do e-mail', () => {
        expect(exDateTomorrowLine({ ...PAYMENT, amountPerUnit: '0.5', paymentDate: '2026-12-14' }, 'pt-BR').text).toBe(
            'Amanhã é a data-com de ITUB4: R$ 0,50 por cota. Pagamento em 14/12.'
        );
        expect(exDateTomorrowLine({ ...PAYMENT, amountPerUnit: '', paymentDate: '' }, 'en').text).toBe('Tomorrow is the ex-date of ITUB4.');
        expect(assemblySoonLine({ name: 'ITUB4', date: '2026-12-04', days: '3' }, 'pt-BR').text).toBe(
            'Em 3 dias, em 04/12, tem assembleia de ITUB4.'
        );
    });
});
