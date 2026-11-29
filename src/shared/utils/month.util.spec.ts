import { describe, expect, it } from 'vitest';
import { monthEndOf, monthEndsBetween, monthsFromTo, shiftMonth } from './month.util';

describe('month.util', () => {
    it('acha o último dia de cada mês, com fevereiro bissexto', () => {
        expect(monthEndOf('2024-02')).toBe('2024-02-29');
        expect(monthEndOf('2025-02')).toBe('2025-02-28');
        expect(monthEndOf('2026-12')).toBe('2026-12-31');
    });

    it('anda meses para a frente e para trás passando pela virada do ano', () => {
        expect(shiftMonth('2026-01', -1)).toBe('2025-12');
        expect(shiftMonth('2025-12', 2)).toBe('2026-02');
    });

    it('lista os meses de um intervalo, vazio quando o fim vem antes', () => {
        expect(monthsFromTo('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
        expect(monthsFromTo('2026-02', '2026-01')).toEqual([]);
    });

    it('lista os fins de mês dentro do intervalo de datas', () => {
        expect(monthEndsBetween('2026-01-31', '2026-03-30')).toEqual(['2026-01-31', '2026-02-28']);
        expect(monthEndsBetween('2026-02-01', '2026-02-27')).toEqual([]);
    });
});
