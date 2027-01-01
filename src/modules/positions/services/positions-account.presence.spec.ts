import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppContext, AppContextData } from '../../../core/context/app-context.port';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { InvestmentImportDomain } from '../domain/investment-import.domain';
import { InvestmentOperationDomain } from '../domain/investment-operation.domain';
import { ManualPriceDomain } from '../domain/manual-price.domain';
import { PositionDomain } from '../domain/position.domain';
import { PositionsAccountPresence } from './positions-account.presence';

const runs: AppContextData[] = [];

interface Flags {
    readonly operations?: boolean;
    readonly positions?: boolean;
    readonly imports?: boolean;
    readonly manualPrices?: boolean;
}

function build(flags: Flags = {}): {
    presence: PositionsAccountPresence;
    hasOps: ReturnType<typeof vi.fn>;
    hasPositions: ReturnType<typeof vi.fn>;
    hasImports: ReturnType<typeof vi.fn>;
    hasPrices: ReturnType<typeof vi.fn>;
} {
    const hasOps: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(flags.operations ?? false);
    const hasPositions: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(flags.positions ?? false);
    const hasImports: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(flags.imports ?? false);
    const hasPrices: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(flags.manualPrices ?? false);
    return {
        presence: new PositionsAccountPresence(
            { hasAny: hasOps } as unknown as InvestmentOperationDomain,
            { hasReal: hasPositions } as unknown as PositionDomain,
            { hasCompleted: hasImports } as unknown as InvestmentImportDomain,
            { hasAny: hasPrices } as unknown as ManualPriceDomain
        ),
        hasOps,
        hasPositions,
        hasImports,
        hasPrices
    };
}

describe('PositionsAccountPresence', () => {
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

    it('detecta operações, posições reais, importações concluídas e preços manuais dentro da company e interrompe na primeira presença', async () => {
        runs.length = 0;
        const empty = build();
        const withOps = build({ operations: true });
        const withPos = build({ positions: true });
        const withImport = build({ imports: true });
        const withPrice = build({ manualPrices: true });

        expect(empty.presence.area).toBe('positions');
        expect(await empty.presence.hasRealData('company-1')).toBe(false);
        expect(await withOps.presence.hasRealData('company-2')).toBe(true);
        expect(withOps.hasPositions).not.toHaveBeenCalled();
        expect(await withPos.presence.hasRealData('company-3')).toBe(true);
        expect(withPos.hasImports).not.toHaveBeenCalled();
        expect(await withImport.presence.hasRealData('company-4')).toBe(true);
        expect(withImport.hasPrices).not.toHaveBeenCalled();
        expect(await withPrice.presence.hasRealData('company-5')).toBe(true);
        expect(runs.map((entry) => entry.companyId)).toEqual(['company-1', 'company-2', 'company-3', 'company-4', 'company-5']);
    });
});
