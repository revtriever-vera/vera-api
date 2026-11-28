import { describe, expect, it } from 'vitest';
import { MAX_SUMMARY_CHARS, priceUpdateDoneText, priceUpdateSummary } from './price-update-texts';

describe('priceUpdateSummary', () => {
    it('diz o que foi visto, na moeda do print e com a data, em pt-BR', () => {
        const summary: string = priceUpdateSummary(
            {
                updates: [
                    { symbol: 'VOO', price: '540.00', currency: 'USD' },
                    { symbol: 'BTC', price: '512300.00', currency: 'BRL' }
                ],
                fresh: ['AAPL'],
                priceDate: '2026-11-28'
            },
            'pt-BR'
        );

        expect(summary).toBe('Atualizar 2 preços: VOO US$ 540,00 · BTC R$ 512.300,00, em 28/11. AAPL já tem cotação automática.');
    });

    it('em inglês, no singular e com várias cotações automáticas', () => {
        const summary: string = priceUpdateSummary(
            { updates: [{ symbol: 'AAPL', price: '230.1', currency: 'USD' }], fresh: ['VOO', 'QQQ'], priceDate: '2026-11-28' },
            'en'
        );

        expect(summary).toBe('Update 1 price: AAPL $230.10, as of 11/28. VOO · QQQ already have automatic quotes.');
    });

    it('lista até cinco preços e cabe no limite do turno', () => {
        const updates = Array.from({ length: 40 }, (_item: unknown, index: number) => ({
            symbol: `TICKER${String(index)}`.padEnd(30, 'X'),
            price: '1234567.12345678',
            currency: 'USD'
        }));

        const summary: string = priceUpdateSummary({ updates, fresh: [], priceDate: '2026-11-28' }, 'pt-BR');

        expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
        expect(summary).toContain('Atualizar 40 preços');
        expect(summary).toMatch(/e mais \d+/);
    });

    it('o texto da confirmação conta os ativos', () => {
        expect(priceUpdateDoneText(2, 'pt-BR')).toBe('Preços atualizados: 2 ativos.');
        expect(priceUpdateDoneText(1, 'en')).toBe('Prices updated: 1 asset.');
    });
});
