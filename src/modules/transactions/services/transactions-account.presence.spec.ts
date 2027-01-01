import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { TransactionDomain } from '../domain/transaction.domain';
import { TransactionsAccountPresence } from './transactions-account.presence';

const runs: AppContextData[] = [];

function build(hasRealResult: boolean): { presence: TransactionsAccountPresence; hasReal: ReturnType<typeof vi.fn> } {
    const hasReal: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(hasRealResult);
    return {
        presence: new TransactionsAccountPresence({ hasReal } as unknown as TransactionDomain),
        hasReal
    };
}

describe('TransactionsAccountPresence', () => {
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

    it('delega para TransactionDomain.hasReal dentro da company informada', async () => {
        runs.length = 0;
        const present = build(true);
        const empty = build(false);

        expect(present.presence.area).toBe('transactions');
        expect(await present.presence.hasRealData('company-1')).toBe(true);
        expect(await empty.presence.hasRealData('company-2')).toBe(false);
        expect(runs.map((entry) => entry.companyId)).toEqual(['company-1', 'company-2']);
        expect(present.hasReal).toHaveBeenCalledTimes(1);
        expect(empty.hasReal).toHaveBeenCalledTimes(1);
    });
});
