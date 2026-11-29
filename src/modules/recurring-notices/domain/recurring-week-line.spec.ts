import { describe, expect, it } from 'vitest';
import { RecentAlert } from '../../recurring/services/recurring-upcoming.service';
import { latestAlertOf, WeekEntry } from './notice-props';
import { weekAlertLine, weekBillsLine } from './recurring-week-line';

const MONDAY: string = '2026-11-30';

function entry(date: string, name: string, amountMinor: number, estimate: boolean = false): WeekEntry {
    return { date, name, amountMinor, estimate, card: false, account: 'Conta' };
}

function alert(kind: RecentAlert['kind'], occurredOn: string, data: RecentAlert['data']): RecentAlert {
    return { kind, seriesName: 'Netflix', occurredOn, data };
}

describe('linha das contas da semana', () => {
    it('conta as contas, soma e diz a primeira e o dia', () => {
        const entries: WeekEntry[] = [
            entry('2026-12-01', 'Aluguel', 100_000),
            entry('2026-12-02', 'Luz', 18_990),
            entry('2026-12-03', 'Internet', 9_990),
            entry('2026-12-05', 'Academia', 14_020)
        ];

        expect(weekBillsLine(entries, MONDAY, 'pt-BR')).toEqual({
            text: 'Contas desta semana: 4, somando R$ 1.430,00. A primeira é Aluguel, na terça.',
            path: '/spending/recurring'
        });
        expect(weekBillsLine(entries, MONDAY, 'en')?.text).toBe(
            'Bills this week: 4, adding up to R$1,430.00. The first is Aluguel, on Tuesday.'
        );
    });

    it('com valor estimado a soma leva "cerca de"; uma conta só e no próprio dia diz "hoje"', () => {
        expect(weekBillsLine([entry(MONDAY, 'Luz', 18_990, true), entry('2026-12-06', 'Gás', 5_000)], MONDAY, 'pt-BR')?.text).toBe(
            'Contas desta semana: 2, somando cerca de R$ 239,90. A primeira é Luz, hoje.'
        );
        expect(weekBillsLine([entry('2026-12-05', 'Academia', 14_020)], MONDAY, 'pt-BR')?.text).toBe(
            'Conta desta semana: Academia, R$ 140,20, no sábado.'
        );
        expect(weekBillsLine([], MONDAY, 'pt-BR')).toBeNull();
    });

    it('o alerta é o mais recente, escrito por tipo', () => {
        const latest = latestAlertOf([
            alert('duplicate_charge', '2026-11-25', {
                firstAmountMinor: 5_590,
                firstDate: '2026-11-24',
                secondAmountMinor: 5_590,
                secondDate: '2026-11-25'
            }),
            alert('price_increase', '2026-11-28', { fromAmountMinor: 3_990, toAmountMinor: 4_490, percent: 12 })
        ]);

        expect(weekAlertLine(latest, 'pt-BR')).toEqual({
            text: 'Para olhar: Netflix subiu de R$ 39,90 para R$ 44,90 (+12%).',
            path: '/spending/recurring'
        });
        expect(
            weekAlertLine(
                latestAlertOf([
                    alert('duplicate_charge', '2026-11-25', {
                        firstAmountMinor: 5_590,
                        firstDate: '2026-11-24',
                        secondAmountMinor: 5_590,
                        secondDate: '2026-11-25'
                    })
                ]),
                'pt-BR'
            )?.text
        ).toBe('Para olhar: Netflix cobrou 2 vezes, R$ 55,90 (24/11) e R$ 55,90 (25/11).');
        expect(weekAlertLine(latestAlertOf([alert('duplicate_account', '2026-11-25', {})]), 'en')?.text).toBe(
            'Worth a look: Netflix looks like the same subscription on two accounts.'
        );
        expect(weekAlertLine(latestAlertOf([]), 'pt-BR')).toBeNull();
    });
});
