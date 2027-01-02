import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { IdUtil } from '../../../shared/utils/id.util';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetsAccountPresence } from './group-targets-account.presence';

const runs: AppContextData[] = [];

describe('GroupTargetsAccountPresence', () => {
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

    it('consulta presença de divisão ativa no contexto da company pedida', async () => {
        runs.length = 0;
        const companyId = IdUtil.newId();
        const presence = new GroupTargetsAccountPresence({
            hasCurrent: vi.fn().mockResolvedValue(true)
        } as unknown as GroupTargetsDomain);

        await expect(presence.hasRealData(companyId)).resolves.toBe(true);
        expect(runs.map((entry) => entry.companyId)).toEqual([companyId]);
    });
});
