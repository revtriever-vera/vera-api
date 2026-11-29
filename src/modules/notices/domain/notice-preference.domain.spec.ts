import { describe, expect, it, vi } from 'vitest';
import { NoticePreferencesRepository } from '../repositories/notice-preferences.repository';
import { defaultEnabled, NoticePreferenceDomain } from './notice-preference.domain';
import { NoticePreference } from './notices.types';

function row(userId: string, type: string, enabled: boolean): NoticePreference {
    return {
        id: `${userId}-${type}`,
        companyId: 'c1',
        userId,
        type,
        enabled,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null
    };
}

function build(rows: readonly NoticePreference[]): NoticePreferenceDomain {
    const repository = {
        listOfUser: vi.fn((userId: string) => Promise.resolve(rows.filter((item) => item.userId === userId))),
        listOfType: vi.fn((type: string) => Promise.resolve(rows.filter((item) => item.type === type))),
        listDisabled: vi.fn((type: string) => Promise.resolve(rows.filter((item) => item.type === type && !item.enabled)))
    };
    return new NoticePreferenceDomain(repository as unknown as NoticePreferencesRepository);
}

describe('preferência do resumo da semana sem escolha gravada', () => {
    it('vale ligada, exceto para quem desligou os dois e-mails semanais antigos', () => {
        expect(defaultEnabled('weekly_summary', new Map())).toBe(true);
        expect(defaultEnabled('weekly_summary', new Map([['recurring_week', false]]))).toBe(true);
        expect(
            defaultEnabled(
                'weekly_summary',
                new Map([
                    ['recurring_week', false],
                    ['portfolio_weekly_changes', false]
                ])
            )
        ).toBe(false);
        expect(defaultEnabled('goal_behind', new Map([['goal_behind', false]]))).toBe(true);
    });

    it('a escolha gravada do resumo vence a herança, nos dois sentidos', async () => {
        const domain: NoticePreferenceDomain = build([
            row('both-off', 'recurring_week', false),
            row('both-off', 'portfolio_weekly_changes', false),
            row('one-off', 'recurring_week', false),
            row('back-on', 'recurring_week', false),
            row('back-on', 'portfolio_weekly_changes', false),
            row('back-on', 'weekly_summary', true),
            row('turned-off', 'weekly_summary', false)
        ]);

        expect([...(await domain.disabledUserIds('weekly_summary'))].sort()).toEqual(['both-off', 'turned-off']);
        expect((await domain.enabledTypesOf('both-off', ['weekly_summary'])).get('weekly_summary')).toBe(false);
        expect((await domain.enabledTypesOf('back-on', ['weekly_summary'])).get('weekly_summary')).toBe(true);
        expect((await domain.enabledTypesOf('one-off', ['weekly_summary'])).get('weekly_summary')).toBe(true);
    });

    it('os outros tipos seguem como antes: só a linha desligada conta', async () => {
        const domain: NoticePreferenceDomain = build([row('u1', 'goal_behind', false), row('u2', 'goal_behind', true)]);

        expect([...(await domain.disabledUserIds('goal_behind'))]).toEqual(['u1']);
    });
});
