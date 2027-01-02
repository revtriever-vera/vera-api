import { describe, expect, it, vi } from 'vitest';
import { AccountSuggestionRequest, StatementFileIntakeService } from '../../statement-import/services/statement-file-intake.service';
import { InboxAttachmentSummary, InboxItem, ItemWithAttachments } from '../domain/spending-inbox.types';
import { InboxAccountSuggestions } from './inbox-account-suggestions.service';
import { InboxViewMapper } from './inbox-view.mapper';

const ITEM_ID: string = '01970000-0000-7000-8000-000000000001';
const CARD_ACCOUNT_ID: string = '01970000-0000-7000-8000-000000000010';
const CHECKING_ACCOUNT_ID: string = '01970000-0000-7000-8000-000000000011';

function reading(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        transactions: 3,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        currency: 'BRL',
        inflowMinor: 0,
        outflowMinor: 12500,
        pagesNotRead: 0,
        institution: 'Nubank',
        numberLast4: null,
        suggestedAccountId: null,
        alreadyImportedAt: null,
        uncategorized: 1,
        ...overrides
    };
}

function attachment(id: string, storedReading: Record<string, unknown> | null): InboxAttachmentSummary {
    return {
        id,
        itemId: ITEM_ID,
        companyId: '01970000-0000-7000-8000-000000000099',
        position: 0,
        fileName: 'fatura.csv',
        contentType: 'text/csv',
        kind: 'csv',
        sizeBytes: 120,
        sha256: 'a'.repeat(64),
        readStatus: storedReading === null ? null : 'ready',
        readReason: null,
        modelPreviewId: null,
        reading: storedReading,
        readAt: storedReading === null ? null : new Date('2026-11-01T10:00:00.000Z'),
        createdAt: new Date('2026-11-01T10:00:00.000Z'),
        updatedAt: new Date('2026-11-01T10:00:00.000Z'),
        deletedAt: null
    } as unknown as InboxAttachmentSummary;
}

function entry(attachments: readonly InboxAttachmentSummary[]): ItemWithAttachments {
    return {
        item: {
            id: ITEM_ID,
            fromEmail: 'pessoa@example.com',
            subject: 'Fatura',
            sentAt: null,
            createdAt: new Date('2026-11-01T10:00:00.000Z'),
            senderStatus: 'known',
            status: 'ready',
            statusReason: null,
            forwardingCode: null,
            confirmedAt: null,
            expiresAt: new Date('2026-11-08T10:00:00.000Z'),
            attachmentsDiscarded: 0
        } as unknown as InboxItem,
        attachments
    };
}

describe('InboxAccountSuggestions', () => {
    it('repassa o tipo de conta guardado na leitura e usa nulo em leituras antigas sem o campo', async () => {
        const suggestAccounts = vi
            .fn<(requests: readonly AccountSuggestionRequest[]) => Promise<(string | null)[]>>()
            .mockResolvedValue([CARD_ACCOUNT_ID, CHECKING_ACCOUNT_ID, null]);
        const service = new InboxAccountSuggestions({ suggestAccounts } as unknown as StatementFileIntakeService);
        const cardAtt = attachment('01970000-0000-7000-8000-000000000021', reading({ accountKind: 'credit_card' }));
        const checkingAtt = attachment('01970000-0000-7000-8000-000000000022', reading({ accountKind: 'checking', numberLast4: '1234' }));
        const legacyAtt = attachment('01970000-0000-7000-8000-000000000023', reading());
        const unreadAtt = attachment('01970000-0000-7000-8000-000000000024', null);

        const result = await service.of([entry([cardAtt, checkingAtt, legacyAtt, unreadAtt])]);

        expect(suggestAccounts).toHaveBeenCalledWith([
            { hint: { institution: 'Nubank', numberLast4: null }, kind: 'credit_card' },
            { hint: { institution: 'Nubank', numberLast4: '1234' }, kind: 'checking' },
            { hint: { institution: 'Nubank', numberLast4: null }, kind: null }
        ]);
        expect(result).toEqual(
            new Map<string, string | null>([
                [cardAtt.id, CARD_ACCOUNT_ID],
                [checkingAtt.id, CHECKING_ACCOUNT_ID],
                [legacyAtt.id, null]
            ])
        );
    });

    it('InboxViewMapper usa a sugestão resolvida e oculta accountKind e numberLast4 da resposta pública', async () => {
        const suggestAccounts = vi.fn().mockResolvedValue([CARD_ACCOUNT_ID]);
        const suggestions = new InboxAccountSuggestions({ suggestAccounts } as unknown as StatementFileIntakeService);
        const mapper = new InboxViewMapper(suggestions);
        const cardAtt = attachment('01970000-0000-7000-8000-000000000031', reading({ accountKind: 'credit_card', numberLast4: '4321' }));

        const view = await mapper.item(entry([cardAtt]));
        const preview = view.attachments[0]?.reading?.preview;

        expect(preview?.suggestedAccountId).toBe(CARD_ACCOUNT_ID);
        expect(preview).not.toHaveProperty('accountKind');
        expect(preview).not.toHaveProperty('numberLast4');
    });
});
