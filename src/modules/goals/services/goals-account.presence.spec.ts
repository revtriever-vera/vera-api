import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { GoalDomain } from '../domain/goal.domain';
import { GoalsAccountPresence } from './goals-account.presence';

const runs: AppContextData[] = [];

function build(hasRealResult: boolean): { presence: GoalsAccountPresence; hasReal: ReturnType<typeof vi.fn> } {
    const hasReal: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(hasRealResult);
    return {
        presence: new GoalsAccountPresence({ hasReal } as unknown as GoalDomain),
        hasReal
    };
}

describe('GoalsAccountPresence', () => {
    beforeAll(() => {
        const context: AppContext = {
            run: <T>(data: AppContextData, fn: () => T): T => {
                runs.push(data);
                return fn();
            },
            get: (): AppContextData => ({ requestId: 'r', locale: 'pt-BR' }),
            getOrNull: (): AppContextData | null => null,
            enrich: vi.fn()
        };
        ContextHolder.set(context);
    });

    it('delega para GoalDomain.hasReal dentro da company informada', async () => {
        runs.length = 0;
        const present = build(true);
        const empty = build(false);

        expect(present.presence.area).toBe('goals');
        expect(await present.presence.hasRealData('company-1')).toBe(true);
        expect(await empty.presence.hasRealData('company-2')).toBe(false);
        expect(runs.map((entry) => entry.companyId)).toEqual(['company-1', 'company-2']);
        expect(present.hasReal).toHaveBeenCalledTimes(1);
        expect(empty.hasReal).toHaveBeenCalledTimes(1);
    });
});
