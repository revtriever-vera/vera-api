import { describe, expect, it, vi } from 'vitest';
import { ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { ClassResolverService } from '../../allocation/services/class-resolver.service';
import { PositionDomain } from '../domain/position.domain';
import { DeclaredPositionData } from '../domain/positions.types';
import { Declaration, DeclaredPositionsService } from './declared-positions.service';

const CDB: DeclaredPositionData = {
    product: 'CDB',
    institution: 'Nubank',
    amountCents: 2000000,
    currency: 'BRL',
    typeGroup: 'fixed_income',
    assetId: null
};
const ROWS: readonly Declaration[] = [
    { data: CDB, classKey: null },
    {
        data: { ...CDB, product: 'PETR4', institution: null, amountCents: 500000, typeGroup: 'acoes_br', assetId: 'stock' },
        classKey: 'acoes_br'
    },
    { data: { ...CDB, product: 'Tesouro IPCA', institution: null, amountCents: 1000000 }, classKey: 'rf_ipca' }
];

type Mock = ReturnType<typeof vi.fn>;

function build(existing: number): { service: DeclaredPositionsService; declare: Mock; assign: Mock } {
    const declare: Mock = vi.fn().mockImplementation((data: DeclaredPositionData) => Promise.resolve({ ...data, id: data.product }));
    const assign: Mock = vi.fn();
    const service: DeclaredPositionsService = new DeclaredPositionsService(
        { countAll: vi.fn().mockResolvedValue(existing), declare } as unknown as PositionDomain,
        { resolveBySystemKey: vi.fn().mockImplementation((id: string) => Promise.resolve({ id })) } as unknown as ClassResolverService,
        { assign } as unknown as ClassAssignmentService
    );
    return { service, declare, assign };
}

describe('DeclaredPositionsService', () => {
    it('grava três saldos e só atribui as classes conhecidas', async () => {
        const kit: ReturnType<typeof build> = build(0);
        await kit.service.save(ROWS);
        expect(kit.declare.mock.calls).toEqual(ROWS.map((row: Declaration) => [row.data]));
        expect(kit.assign.mock.calls).toEqual([
            ['position', 'PETR4', 'acoes_br'],
            ['fixed_income', 'Tesouro IPCA', 'rf_ipca']
        ]);
    });
    it('respeita o limite de posições da conta antes de escrever', async () => {
        const kit: ReturnType<typeof build> = build(499);
        await expect(kit.service.save(ROWS)).rejects.toMatchObject({ code: 'positions.limit_reached' });
        expect(kit.declare).not.toHaveBeenCalled();
    });
});
