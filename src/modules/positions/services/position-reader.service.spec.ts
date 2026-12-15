import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { PositionDomain } from '../domain/position.domain';
import { PositionReaderService } from './position-reader.service';

describe('PositionReaderService', () => {
    it('lista as posições da company do contexto, pelo filtro de titular', async () => {
        const listByHolder: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([{ id: 'p1' }]);

        await expect(new PositionReaderService({ listByHolder } as unknown as PositionDomain).listForCompany(ANY_HOLDER)).resolves.toEqual([
            { id: 'p1' }
        ]);
        expect(listByHolder).toHaveBeenCalledWith(ANY_HOLDER);
    });
});

it('um saldo declarado é da conta toda e não de um titular específico', async () => {
    const listDeclared: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue([{ id: 'balance' }]);
    const reader: PositionReaderService = new PositionReaderService({ listDeclared } as unknown as PositionDomain);
    expect(await reader.declaredForCompany({ kind: 'person', userId: 'a' })).toEqual([]);
    expect(listDeclared).not.toHaveBeenCalled();
    expect(await reader.declaredForCompany({ kind: 'all' })).toEqual([{ id: 'balance' }]);
    expect(await reader.declaredForCompany(ANY_HOLDER)).toEqual([{ id: 'balance' }]);
});
