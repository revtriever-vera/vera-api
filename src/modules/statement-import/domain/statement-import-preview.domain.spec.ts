import { describe, expect, it, vi } from 'vitest';
import { StatementImportPreviewsRepository } from '../repositories/statement-import-previews.repository';
import { OpenModelPreview, StatementImportPreviewDomain } from './statement-import-preview.domain';
import { ModelReading, StatementImportPreview } from './statement-import.types';

const READING: ModelReading = { rows: [], rejections: [], currency: 'BRL', accountHint: null, pagesNotRead: [] };

function openUntil(expiresAt: Date): OpenModelPreview {
    return { preview: { id: 'preview-1', expiresAt } as unknown as StatementImportPreview, reading: READING };
}

function build() {
    const previews = {
        create: vi.fn().mockImplementation((data: object) => Promise.resolve({ id: 'preview-1', ...data })),
        extendExpiry: vi.fn()
    };
    return { domain: new StatementImportPreviewDomain(previews as unknown as StatementImportPreviewsRepository), previews };
}

describe('StatementImportPreviewDomain, prazo da prévia', () => {
    it('a prévia vale 30 minutos, ou até a data pedida por quem precisa dela por mais tempo', async () => {
        const { domain, previews } = build();
        const now: Date = new Date('2026-11-28T12:00:00.000Z');
        const until: Date = new Date('2026-12-05T12:00:00.000Z');

        await domain.create({ createdBy: null, fileSha256: 'abc', fileName: 'a.pdf', reading: READING, keepUntil: null }, now);
        await domain.create({ createdBy: null, fileSha256: 'abc', fileName: 'a.pdf', reading: READING, keepUntil: until }, now);

        expect(previews.create.mock.calls.map((call: unknown[]) => (call[0] as { expiresAt: Date }).expiresAt)).toEqual([
            new Date('2026-11-28T12:30:00.000Z'),
            until
        ]);
    });

    it('estende a prévia aberta só quando ela venceria antes', async () => {
        const { domain, previews } = build();
        const until: Date = new Date('2026-12-05T12:00:00.000Z');
        const later: OpenModelPreview = openUntil(new Date('2026-12-06T12:00:00.000Z'));
        previews.extendExpiry.mockResolvedValue({ id: 'preview-1', expiresAt: until });

        await expect(domain.keepOpenUntil(later, until)).resolves.toBe(later);
        expect(previews.extendExpiry).not.toHaveBeenCalled();

        const extended: OpenModelPreview = await domain.keepOpenUntil(openUntil(new Date('2026-11-28T12:30:00.000Z')), until);
        expect(previews.extendExpiry).toHaveBeenCalledWith('preview-1', until);
        expect(extended.preview.expiresAt).toEqual(until);
    });
});
