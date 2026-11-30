import { describe, expect, it } from 'vitest';
import { closedWeekEnds, DatedPrice, resolveClose, weekEndOf } from './period-closes';

const NOW: Date = new Date('2026-11-29T15:00:00Z');

function price(date: string, value: string): DatedPrice {
    return { date, price: value, adjustedPrice: null };
}

describe('closedWeekEnds', () => {
    it('com hoje = 2026-11-29, as 12 semanas fechadas vão de 2026-09-11 até 2026-11-27, com as sextas de novembro', () => {
        const weeks: string[] = closedWeekEnds(12, NOW);

        expect(weeks).toHaveLength(12);
        expect(weeks[0]).toBe('2026-09-11');
        expect(weeks.at(-1)).toBe('2026-11-27');
        expect(weeks.filter((week: string) => week.startsWith('2026-11'))).toEqual([
            '2026-11-06',
            '2026-11-13',
            '2026-11-20',
            '2026-11-27'
        ]);
    });

    it('a semana de hoje só fecha depois da sexta, no fuso de Brasília', () => {
        expect(closedWeekEnds(1, new Date('2026-11-27T20:00:00Z')).at(-1)).toBe('2026-11-20');
        expect(closedWeekEnds(1, new Date('2026-11-28T02:00:00Z')).at(-1)).toBe('2026-11-20');
        expect(closedWeekEnds(1, new Date('2026-11-28T04:00:00Z')).at(-1)).toBe('2026-11-27');
    });

    it('a sexta de qualquer dia da semana', () => {
        expect(weekEndOf('2026-11-23')).toBe('2026-11-27');
        expect(weekEndOf('2026-11-27')).toBe('2026-11-27');
    });
});

describe('resolveClose', () => {
    it('semana com feriado na sexta usa o pregão de quinta', () => {
        const resolved = resolveClose([price('2026-11-18', '10'), price('2026-11-19', '11')], '2026-11-20', 'week', NOW);

        expect(resolved).toEqual({ outcome: 'found', point: price('2026-11-19', '11') });
    });

    it('nada na semana e a fonte com dado depois dela: nunca virá', () => {
        expect(resolveClose([price('2026-11-24', '10')], '2026-11-20', 'week', NOW).outcome).toBe('never_available');
    });

    it('nada na semana nem depois: ainda não veio até sexta + 7 dias, e depois nunca virá', () => {
        expect(resolveClose([price('2026-11-10', '10')], '2026-11-27', 'week', NOW).outcome).toBe('not_yet_available');
        expect(resolveClose([], '2026-11-27', 'week', new Date('2026-12-04T15:00:00Z')).outcome).toBe('not_yet_available');
        expect(resolveClose([], '2026-11-27', 'week', new Date('2026-12-05T15:00:00Z')).outcome).toBe('never_available');
        expect(resolveClose([], '2026-11-20', 'week', NOW).outcome).toBe('never_available');
    });

    it('no mês, o último pregão do mês até a data', () => {
        const points: DatedPrice[] = [price('2026-10-30', '9'), price('2026-10-01', '8'), price('2026-11-02', '7')];

        expect(resolveClose(points, '2026-10-31', 'month', NOW).point?.date).toBe('2026-10-30');
    });
});
