import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { NetWorthAccountPresence } from './net-worth-account.presence';

const runs: AppContextData[] = [];

function build(hasAnyResult: boolean): { presence: NetWorthAccountPresence; hasAny: ReturnType<typeof vi.fn> } {
    const hasAny: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(hasAnyResult);
    return {
        presence: new NetWorthAccountPresence({ hasAny } as unknown as NetWorthItemDomain),
        hasAny
    };
}

describe('NetWorthAccountPresence', () => {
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

    it('delega para NetWorthItemDomain.hasAny dentro da company informada', async () => {
        runs.length = 0;
        const present = build(true);
        const empty = build(false);

        expect(present.presence.area).toBe('net_worth');
        expect(await present.presence.hasRealData('company-1')).toBe(true);
        expect(await empty.presence.hasRealData('company-2')).toBe(false);
        expect(runs.map((entry) => entry.companyId)).toEqual(['company-1', 'company-2']);
        expect(present.hasAny).toHaveBeenCalledTimes(1);
        expect(empty.hasAny).toHaveBeenCalledTimes(1);
    });
});
