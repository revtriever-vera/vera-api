import { describe, expect, it } from 'vitest';
import { goalBehindLine } from './goal-behind-line';

describe('linha do objetivo atrasado', () => {
    it('com um objetivo diz o nome e quanto falta; com mais, quantos', () => {
        expect(goalBehindLine({ count: '1', name: 'Viagem', remainingMinor: '1200000' }, 'pt-BR')).toEqual({
            text: 'Objetivo atrasado: Viagem. Faltam R$ 12.000.',
            path: '/portfolio/goals'
        });
        expect(goalBehindLine({ count: '3', name: 'Viagem', remainingMinor: '1' }, 'pt-BR').text).toBe('3 objetivos atrasados.');
        expect(goalBehindLine({ count: '1', name: 'Trip', remainingMinor: '50000' }, 'en').text).toBe('Goal behind: Trip. R$500 to go.');
    });
});
