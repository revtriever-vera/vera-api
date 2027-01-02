import { describe, expect, it, vi } from 'vitest';
import { makeClass } from '../../../../test/support/allocation-factories';
import { ClassReaderService } from '../../allocation/services/class-reader.service';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem, GroupTargetMap } from '../domain/group-targets.types';
import { GroupTargetsService } from './group-targets.service';

const SAVED_ITEMS: GroupTargetItem[] = [
    { group: 'fixed_income', targetBps: 6000 },
    { group: 'stocks', targetBps: 2500 },
    { group: 'real_estate_funds', targetBps: 1500 },
    { group: 'international', targetBps: 0 },
    { group: 'crypto', targetBps: 0 }
];

const SAVED_MAP: GroupTargetMap = {
    fixed_income: 6000,
    stocks: 2500,
    real_estate_funds: 1500,
    international: 0,
    crypto: 0
};

describe('GroupTargetsService', () => {
    it('devolve a divisão salva sem consultar as classes legadas', async () => {
        const listEditedForCompany = vi.fn();
        const service = new GroupTargetsService(
            {
                findCurrent: vi.fn().mockResolvedValue({ targets: SAVED_ITEMS, updatedAt: '2027-01-02T10:00:00.000Z' }),
                findCurrentMap: vi.fn().mockResolvedValue(SAVED_MAP)
            } as unknown as GroupTargetsDomain,
            { listEditedForCompany } as unknown as ClassReaderService
        );

        await expect(service.read()).resolves.toEqual({
            chosen: true,
            targets: SAVED_ITEMS,
            suggestedTargets: null,
            updatedAt: '2027-01-02T10:00:00.000Z'
        });
        await expect(service.readForContribution()).resolves.toEqual({ targets: SAVED_MAP, suggestedTargets: null });
        expect(listEditedForCompany).not.toHaveBeenCalled();
    });

    it('sem divisão escolhida, sugere metas legadas editadas mas mantém chosen=false e targets=null', async () => {
        const edited = [
            makeClass({ systemKey: 'rf_pos', targetBps: 3000 }),
            makeClass({ systemKey: 'rf_pre', targetBps: 1000 }),
            makeClass({ systemKey: 'rf_ipca', targetBps: 2000 }),
            makeClass({ systemKey: 'acoes_br', targetBps: 2500 }),
            makeClass({ systemKey: 'fii', targetBps: 1500 }),
            makeClass({ systemKey: 'acoes_eua', targetBps: 0 }),
            makeClass({ systemKey: 'reits', targetBps: 0 }),
            makeClass({ systemKey: 'cripto', targetBps: 0 })
        ];
        const service = new GroupTargetsService(
            {
                findCurrent: vi.fn().mockResolvedValue(null),
                findCurrentMap: vi.fn().mockResolvedValue(null)
            } as unknown as GroupTargetsDomain,
            { listEditedForCompany: vi.fn().mockResolvedValue(edited) } as unknown as ClassReaderService
        );

        await expect(service.read()).resolves.toEqual({
            chosen: false,
            targets: null,
            suggestedTargets: SAVED_ITEMS,
            updatedAt: null
        });
        await expect(service.readForContribution()).resolves.toEqual({ targets: null, suggestedTargets: SAVED_ITEMS });
    });

    it('sem divisão escolhida e sem metas legadas editadas, devolve suggestedTargets=null', async () => {
        const service = new GroupTargetsService(
            {
                findCurrent: vi.fn().mockResolvedValue(null),
                findCurrentMap: vi.fn().mockResolvedValue(null)
            } as unknown as GroupTargetsDomain,
            { listEditedForCompany: vi.fn().mockResolvedValue(null) } as unknown as ClassReaderService
        );

        await expect(service.read()).resolves.toEqual({
            chosen: false,
            targets: null,
            suggestedTargets: null,
            updatedAt: null
        });
        await expect(service.readForContribution()).resolves.toEqual({ targets: null, suggestedTargets: null });
    });
});
