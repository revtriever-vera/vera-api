import { describe, expect, it, vi } from 'vitest';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { FixedIncomeTitleDomain } from '../domain/fixed-income-title.domain';
import { FixedIncomeTitleReaderService } from './fixed-income-title-reader.service';

describe('FixedIncomeTitleReaderService', () => {
    it('lista apenas títulos reais pelo filtro de titular', async () => {
        const listByHolder = vi.fn().mockResolvedValue([
            { id: 't1', isSample: false },
            { id: 't2', isSample: true }
        ]);
        const service = new FixedIncomeTitleReaderService({ listByHolder } as unknown as FixedIncomeTitleDomain);

        await expect(service.listRealByHolder(ANY_HOLDER)).resolves.toEqual([{ id: 't1', isSample: false }]);
    });

    it('devolve apenas títulos reais em findRealById e oculta exemplos ou ausentes', async () => {
        const findById = vi
            .fn()
            .mockResolvedValueOnce({ id: 't1', isSample: false })
            .mockResolvedValueOnce({ id: 't2', isSample: true })
            .mockResolvedValueOnce(null);
        const service = new FixedIncomeTitleReaderService({ findById } as unknown as FixedIncomeTitleDomain);

        await expect(service.findRealById('t1')).resolves.toEqual({ id: 't1', isSample: false });
        await expect(service.findRealById('t2')).resolves.toBeNull();
        await expect(service.findRealById('t3')).resolves.toBeNull();
    });
});
