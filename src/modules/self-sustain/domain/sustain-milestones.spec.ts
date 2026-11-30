import { describe, expect, it } from 'vitest';
import { sustainMilestoneData, sustainMilestoneLine } from './sustain-milestone-line';
import { milestoneNoticeKeyOf, milestoneReached, milestoneToNotify } from './sustain-milestones';

describe('marcos da cobertura', () => {
    it('o marco alcançado é o mais alto até a cobertura: 10%, 25%, 50%, 75% e 100%', () => {
        expect(milestoneReached(999)).toBeNull();
        expect(milestoneReached(1_000)).toBe(1_000);
        expect(milestoneReached(2_499)).toBe(1_000);
        expect(milestoneReached(5_000)).toBe(5_000);
        expect(milestoneReached(9_999)).toBe(7_500);
        expect(milestoneReached(25_000)).toBe(10_000);
    });

    it('avisa só o marco acima do último avisado, e um salto de vários marcos vira um aviso do mais alto', () => {
        expect(milestoneToNotify(1_200, null)).toBe(1_000);
        expect(milestoneToNotify(5_600, null)).toBe(5_000);
        expect(milestoneToNotify(5_600, 1_000)).toBe(5_000);
        expect(milestoneToNotify(1_500, 1_000)).toBeNull();
        expect(milestoneToNotify(1_500, 2_500)).toBeNull();
        expect(milestoneToNotify(500, null)).toBeNull();
    });

    it('a chave do aviso leva o escopo e o marco, para não repetir o mesmo marco', () => {
        expect(milestoneNoticeKeyOf(2_500)).toBe('vera:self_sustain_milestone:2500');
    });

    it('a linha do sino diz o marco em cada idioma e leva para Gastos', () => {
        expect(sustainMilestoneLine(sustainMilestoneData(1_000), 'pt-BR')).toEqual({
            text: 'Seus investimentos já pagam 10% dos seus gastos.',
            path: '/spending'
        });
        expect(sustainMilestoneLine(sustainMilestoneData(10_000), 'en')).toEqual({
            text: 'Your investments already pay for 100% of your spending.',
            path: '/spending'
        });
    });
});
