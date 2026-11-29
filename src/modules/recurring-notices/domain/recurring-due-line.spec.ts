import { describe, expect, it } from 'vitest';
import { recurringDueData, recurringDueLine } from './recurring-due-line';

describe('linha da conta que vence amanhã', () => {
    it('diz o nome e o valor, com "cerca de" quando o valor é estimado', () => {
        const data: Record<string, string> = recurringDueData({
            name: 'Netflix',
            amountMinor: 5590,
            estimate: false,
            card: true,
            account: 'Cartão',
            lastDate: '2026-11-02'
        });

        expect(data).toEqual({ name: 'Netflix', amountMinor: '5590', estimate: 'false' });
        expect(recurringDueLine(data, 'pt-BR')).toEqual({ text: 'Amanhã vence Netflix: R$ 55,90.', path: '/spending/recurring' });
        expect(recurringDueLine({ ...data, estimate: 'true' }, 'pt-BR').text).toBe('Amanhã vence Netflix: cerca de R$ 55,90.');
        expect(recurringDueLine({ ...data, estimate: 'true' }, 'en').text).toBe('Netflix is due tomorrow: about R$55.90.');
    });
});
