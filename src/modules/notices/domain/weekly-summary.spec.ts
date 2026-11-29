import { describe, expect, it } from 'vitest';
import { NoticeSummaryChain } from './notices.types';
import {
    alsoThisWeekLine,
    chainAfterRun,
    composeSummary,
    linesOfBody,
    nextSummarySlot,
    pendingRunOf,
    SUMMARY_MAX_EMPTY_WEEKS
} from './weekly-summary';

const SAO_PAULO: string = 'America/Sao_Paulo';

function chainOf(overrides: Partial<NoticeSummaryChain> = {}): NoticeSummaryChain {
    return {
        id: 'chain',
        companyId: 'c1',
        emptyWeeks: 0,
        scheduledFor: null,
        lastRunOn: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...overrides
    };
}

describe('resumo da semana: prazo, corrente e montagem', () => {
    it('o próximo resumo é segunda às 9h30 no fuso da conta; depois das 9h30 de segunda, a segunda seguinte', () => {
        expect(nextSummarySlot(SAO_PAULO, new Date('2026-11-27T15:00:00Z'))).toEqual({
            date: '2026-11-30',
            at: new Date('2026-11-30T12:30:00Z')
        });
        expect(nextSummarySlot(SAO_PAULO, new Date('2026-11-30T12:00:00Z')).date).toBe('2026-11-30');
        expect(nextSummarySlot(SAO_PAULO, new Date('2026-11-30T12:30:00Z')).date).toBe('2026-12-07');
        expect(nextSummarySlot('Europe/Lisbon', new Date('2026-11-29T23:00:00Z'))).toEqual({
            date: '2026-11-30',
            at: new Date('2026-11-30T09:30:00Z')
        });
    });

    it('um resumo agendado e ainda não rodado continua valendo; rodado ou vencido, não', () => {
        expect(pendingRunOf(null, '2026-11-27')).toBeNull();
        expect(pendingRunOf(chainOf({ scheduledFor: '2026-11-30' }), '2026-11-27')).toBe('2026-11-30');
        expect(pendingRunOf(chainOf({ scheduledFor: '2026-11-30' }), '2026-11-30')).toBe('2026-11-30');
        expect(pendingRunOf(chainOf({ scheduledFor: '2026-11-30', lastRunOn: '2026-11-30' }), '2026-11-30')).toBeNull();
        expect(pendingRunOf(chainOf({ scheduledFor: '2026-11-23' }), '2026-11-30')).toBeNull();
    });

    it('um resumo com linha zera a contagem; o quarto vazio seguido para a corrente', () => {
        expect(chainAfterRun(chainOf({ emptyWeeks: 3 }), '2026-11-30', true)).toEqual({ emptyWeeks: 0, next: '2026-12-07' });
        expect(chainAfterRun(chainOf({ emptyWeeks: 2 }), '2026-11-30', false)).toEqual({ emptyWeeks: 3, next: '2026-12-07' });
        expect(chainAfterRun(chainOf({ emptyWeeks: SUMMARY_MAX_EMPTY_WEEKS - 1 }), '2026-11-30', false)).toEqual({
            emptyWeeks: SUMMARY_MAX_EMPTY_WEEKS,
            next: null
        });
    });

    it('"Também nesta semana" só com aviso que ficou no app, no singular e no plural, em pt-BR e inglês', () => {
        expect(alsoThisWeekLine(0, 'pt-BR')).toBeNull();
        expect(alsoThisWeekLine(1, 'pt-BR')?.text).toBe('Também nesta semana: 1 aviso ficou no app.');
        expect(alsoThisWeekLine(4, 'pt-BR')?.text).toBe('Também nesta semana: 4 avisos ficaram no app.');
        expect(alsoThisWeekLine(2, 'en')?.text).toBe('Also this week: 2 notices stayed in the app.');
    });

    it('os avisos do dia vêm primeiro, depois as linhas do resumo; o título é a primeira linha', () => {
        const composed = composeSummary(
            [{ noticeId: 'n1', type: 'recurring_due', group: 'bills', text: 'Amanhã vence Luz.', path: '/spending/recurring' }],
            [{ text: 'Proventos: R$ 10,00 recebidos na semana passada.', path: '/portfolio/agenda' }]
        );

        expect(composed.title).toBe('Amanhã vence Luz.');
        expect(composed.body).toBe('Amanhã vence Luz.\nProventos: R$ 10,00 recebidos na semana passada.');
        expect(composed.lines.map((line) => [line.type, line.group])).toEqual([
            ['recurring_due', 'bills'],
            ['weekly_summary', 'weekly_summary']
        ]);
        expect(linesOfBody(composed.body)).toHaveLength(2);
    });
});
