import { describe, expect, it, vi } from 'vitest';
import { makeClass } from '../../../../test/support/allocation-factories';
import { AssetClass } from '../domain/allocation.types';
import { AssetClassDomain } from '../domain/asset-class.domain';
import { AllocationLogService } from './allocation-log.service';
import { AllocationMetricsService } from './allocation-metrics.service';
import { ClassReaderService } from './class-reader.service';

function build(
    seeded: number,
    active: AssetClass[] = [makeClass()]
): {
    service: ClassReaderService;
    ensureDefaults: ReturnType<typeof vi.fn>;
    defaultsSeeded: ReturnType<typeof vi.fn>;
    classAction: ReturnType<typeof vi.fn>;
} {
    const ensureDefaults: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(Array.from({ length: seeded }, () => makeClass()));
    const defaultsSeeded: ReturnType<typeof vi.fn> = vi.fn();
    const classAction: ReturnType<typeof vi.fn> = vi.fn();
    const domain: AssetClassDomain = {
        ensureDefaults,
        listActive: vi.fn().mockResolvedValue(active)
    } as unknown as AssetClassDomain;
    const service: ClassReaderService = new ClassReaderService(
        domain,
        { defaultsSeeded } as unknown as AllocationLogService,
        { classAction } as unknown as AllocationMetricsService
    );
    return { service, ensureDefaults, defaultsSeeded, classAction };
}

describe('ClassReaderService', () => {
    it('registra log e métrica quando semeia as classes padrão', async () => {
        const { service, defaultsSeeded, classAction } = build(8);

        await expect(service.listForCompany()).resolves.toHaveLength(1);

        expect(defaultsSeeded).toHaveBeenCalledWith(8);
        expect(classAction).toHaveBeenCalledWith('seeded', 8);
    });

    it('não registra nada quando as classes padrão já existiam', async () => {
        const { service, defaultsSeeded, classAction } = build(0);

        await service.listForCompany();

        expect(defaultsSeeded).not.toHaveBeenCalled();
        expect(classAction).not.toHaveBeenCalled();
    });

    it('listEditedForCompany devolve null sem semear quando não há classes ou seguem a divisão de fábrica', async () => {
        const empty = build(0, []);
        const factory = build(0, [
            makeClass({ systemKey: 'rf_pos', targetBps: 2000 }),
            makeClass({ systemKey: 'acoes_br', targetBps: 1500 })
        ]);

        await expect(empty.service.listEditedForCompany()).resolves.toBeNull();
        await expect(factory.service.listEditedForCompany()).resolves.toBeNull();
        expect(empty.ensureDefaults).not.toHaveBeenCalled();
        expect(factory.ensureDefaults).not.toHaveBeenCalled();
    });

    it('listEditedForCompany devolve as classes quando alguma meta saiu do padrão de fábrica', async () => {
        const edited = [
            makeClass({ systemKey: 'rf_pos', targetBps: 6000 }),
            makeClass({ systemKey: 'acoes_br', targetBps: 4000 })
        ];
        const { service, ensureDefaults } = build(0, edited);

        await expect(service.listEditedForCompany()).resolves.toEqual(edited);
        expect(ensureDefaults).not.toHaveBeenCalled();
    });
});
