import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_REFUSALS } from '../../../../test/support/gateway-refusals';
import { providerCallErrorOf } from '../../../core/llm/drivers/provider-failures';
import { LlmProviderUnavailableError } from '../../../core/llm/llm.errors';
import { StatementFileIntakeService, StatementModelOutcome } from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxAttachment, InboxItem } from '../domain/spending-inbox.types';
import { InboxAttachmentSealer } from './inbox-attachment-sealer.service';
import { InboxModelReader, unreadableReasonOf } from './inbox-model-reader.service';

const EXPIRES_AT: Date = new Date('2026-12-05T12:00:00.000Z');
const NOW: Date = new Date('2026-11-28T12:00:00.000Z');
const ITEM = { id: 'item-1', expiresAt: EXPIRES_AT } as unknown as InboxItem;

function attachment(id: string, overrides: Partial<InboxAttachment> = {}): InboxAttachment {
    return { id, fileName: `${id}.pdf`, readStatus: null, readReason: null, ...overrides } as unknown as InboxAttachment;
}

const READ: StatementModelOutcome = {
    kind: 'read',
    reading: {
        previewId: 'preview-1',
        expiresAt: EXPIRES_AT.toISOString(),
        transactions: 3,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-05',
        currency: 'BRL',
        inflowMinor: 500000,
        outflowMinor: 16290,
        pagesNotRead: 0,
        suggestedAccountId: null,
        institution: 'Banco Exemplo',
        numberLast4: null,
        alreadyImportedAt: null,
        uncategorized: 1,
        sample: []
    }
};

function build(before: InboxAttachment[], after: InboxAttachment[], outcomes: StatementModelOutcome[]) {
    const items = {
        modelReadableAttachmentsOf: vi.fn().mockResolvedValueOnce(before).mockResolvedValue(after),
        recordAttachmentRead: vi.fn()
    };
    const sealer = { open: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.7')) };
    const statements = { readWithModel: vi.fn() };
    outcomes.forEach((outcome: StatementModelOutcome) => statements.readWithModel.mockResolvedValueOnce(outcome));
    const reader = new InboxModelReader(
        items as unknown as InboxItemDomain,
        sealer as unknown as InboxAttachmentSealer,
        statements as unknown as StatementFileIntakeService
    );
    return { reader, items, statements };
}

describe('InboxModelReader', () => {
    it('lê só os anexos ainda não lidos, guarda a prévia até o item vencer e fica pronto', async () => {
        const done: InboxAttachment = attachment('a', { readStatus: 'ready' });
        const { reader, items, statements } = build([done, attachment('b')], [done, attachment('b', { readStatus: 'ready' })], [READ]);

        await expect(reader.read(ITEM, NOW)).resolves.toBeNull();

        expect(statements.readWithModel).toHaveBeenCalledTimes(1);
        expect(statements.readWithModel).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'b.pdf' }), EXPIRES_AT);
        expect(items.recordAttachmentRead).toHaveBeenCalledWith(
            'b',
            expect.objectContaining({ status: 'ready', previewId: 'preview-1', reading: expect.objectContaining({ transactions: 3 }) }),
            NOW
        );
    });

    it('o ilegível guarda o motivo, e sem modelo configurado para sem gravar nada', async () => {
        const unreadable: InboxAttachment = attachment('a', { readStatus: 'unreadable', readReason: 'no_transactions' });
        const first = build(
            [attachment('a')],
            [unreadable],
            [{ kind: 'unreadable', reason: 'imports.model_unreadable', detail: 'no_transactions' }]
        );

        await expect(first.reader.read(ITEM, NOW)).resolves.toBeNull();
        expect(first.items.recordAttachmentRead).toHaveBeenCalledWith('a', { status: 'unreadable', reason: 'no_transactions' }, NOW);

        const second = build([attachment('a')], [], [{ kind: 'unavailable' }]);
        await expect(second.reader.read(ITEM, NOW)).resolves.toEqual({ status: 'unreadable', reason: 'model_unavailable' });
        expect(second.items.recordAttachmentRead).not.toHaveBeenCalled();
    });

    it.each(GATEWAY_REFUSALS)('a recusa de privacidade mantém model_unavailable e interrompe os anexos (caso %#)', async (body) => {
        const { reader, statements, items } = build([attachment('a'), attachment('b')], [], []);
        const error = new LlmProviderUnavailableError(providerCallErrorOf(body, false).logReason, 1);
        const preview = vi.fn().mockRejectedValue(error);
        const intake = new StatementFileIntakeService(
            {} as never,
            { preview } as never,
            {} as never,
            {} as never,
            {} as never,
            { isGranted: vi.fn() } as never
        );
        statements.readWithModel.mockImplementation(intake.readWithModel.bind(intake));

        await expect(reader.read(ITEM, NOW)).resolves.toEqual({ status: 'unreadable', reason: 'model_unavailable' });
        expect(preview).toHaveBeenCalledTimes(1);
        expect(items.recordAttachmentRead).not.toHaveBeenCalled();
    });

    it('a cota estourada sobe para quem chamou, sem gravar o anexo', async () => {
        const { reader, items, statements } = build([attachment('a')], [], []);
        statements.readWithModel.mockRejectedValueOnce(new Error('cap'));

        await expect(reader.read(ITEM, NOW)).rejects.toThrow('cap');
        expect(items.recordAttachmentRead).not.toHaveBeenCalled();
    });

    it('traduz os códigos do leitor num motivo fechado', () => {
        expect(unreadableReasonOf('imports.model_unreadable', 'invalid_response')).toBe('unreadable');
        expect(unreadableReasonOf('file.unreadable', null)).toBe('unreadable');
        expect(unreadableReasonOf('file.too_many_pages', null)).toBe('too_many_pages');
        expect(unreadableReasonOf('imports.invalid_file', 'date_range_too_wide')).toBe('invalid_file');
    });

    it('o PDF com senha nunca vai ao modelo, e o que falta ler conta como pendente', async () => {
        const locked: InboxAttachment = attachment('a', { readStatus: 'unreadable', readReason: 'password_protected' });
        const { reader, statements } = build([locked], [locked], []);

        await expect(reader.read(ITEM, NOW)).resolves.toBeNull();
        expect(statements.readWithModel).not.toHaveBeenCalled();
        await expect(reader.hasPending('item-1')).resolves.toBe(false);

        const retry = build([attachment('b', { readStatus: 'unreadable', readReason: 'unreadable' })], [], []);
        await expect(retry.reader.hasPending('item-1')).resolves.toBe(true);
    });

    it('traduz as falhas do OFX e do CSV num motivo fechado', () => {
        expect(unreadableReasonOf('imports.unsupported_format', null)).toBe('unsupported');
        expect(unreadableReasonOf('imports.mapping_required', null)).toBe('unsupported');
        expect(unreadableReasonOf('imports.invalid_file', 'no_valid_rows')).toBe('empty');
    });
});
