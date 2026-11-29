import { describe, expect, it } from 'vitest';
import { NoticeTypeWithoutLineError, UnknownNoticeTypeError } from '../domain/notices.errors';
import { NoticeLine } from '../domain/notices.types';
import { NoticeTypeRegistry } from './notice-type.registry';

describe('NoticeTypeRegistry', () => {
    it('lists the registered types sorted and knows which exist', () => {
        const registry: NoticeTypeRegistry = new NoticeTypeRegistry();
        registry.register({ type: 'recurring_week', template: 'recurring-week', group: 'weekly_summary', priority: 7 });
        registry.register({ type: 'goal_behind', template: 'goal-behind', group: 'goals', priority: 4 });

        expect(registry.types()).toEqual(['goal_behind', 'recurring_week']);
        expect(registry.has('goal_behind')).toBe(true);
        expect(registry.has('other')).toBe(false);
        expect(registry.require('goal_behind').template).toBe('goal-behind');
        expect(registry.require('goal_behind').group).toBe('goals');
    });

    it('fails loud for a type nobody registered', () => {
        expect(() => new NoticeTypeRegistry().require('other')).toThrow(UnknownNoticeTypeError);
    });

    it('hands out the line renderer and refuses a type that has none', () => {
        const registry: NoticeTypeRegistry = new NoticeTypeRegistry();
        registry.register({
            type: 'with_line',
            template: 'notices-daily',
            group: 'bills',
            priority: 1,
            line: (data): NoticeLine => ({ text: data['text'] ?? '', path: '/' })
        });
        registry.register({ type: 'without_line', template: 'other', group: 'goals', priority: 4 });

        expect(registry.requireLine('with_line')({ text: 'Oi' }, 'pt-BR')).toEqual({ text: 'Oi', path: '/' });
        expect(registry.lineOf('without_line')).toBeNull();
        expect(registry.lineOf('missing')).toBeNull();
        expect(() => registry.requireLine('without_line')).toThrow(NoticeTypeWithoutLineError);
    });
});
