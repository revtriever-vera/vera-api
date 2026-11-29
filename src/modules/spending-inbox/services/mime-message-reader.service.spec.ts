import { describe, expect, it } from 'vitest';
import { buildMessage, sampleAttachments } from '../../../../scripts/inbox-message-core';
import { parseSpendingInboxConfig, SpendingInboxSettings } from '../config/spending-inbox.config';
import { InboxInvalidMessageError } from '../domain/spending-inbox.errors';
import { ReceivedMessage } from '../domain/spending-inbox.types';
import { MimeMessageReader } from './mime-message-reader.service';

function readerWith(overrides: Partial<SpendingInboxSettings> = {}): MimeMessageReader {
    return new MimeMessageReader({ ...parseSpendingInboxConfig({ IS_LOCAL: 'true' }), ...overrides });
}

function sample(messageId: string = 'id-1@banco.example'): Buffer {
    return buildMessage({
        from: 'Banco <Faturas@Banco-Exemplo.com.br>',
        to: 'extrato+abc@inbox.example.com',
        messageId,
        subject: 'Sua fatura',
        attachments: [...sampleAttachments('2026-11-28'), { fileName: 'nota.txt', contentType: 'text/plain', bytes: Buffer.from('texto') }]
    });
}

describe('MimeMessageReader', () => {
    it('reads the From header, the subject, the Message-ID and keeps only statement attachments', async () => {
        const message: ReceivedMessage = await readerWith().read(sample());

        expect(message).toMatchObject({
            messageId: 'id-1@banco.example',
            fromEmail: 'faturas@banco-exemplo.com.br',
            subject: 'Sua fatura',
            discarded: 1
        });
        expect(message.sentAt).toBeInstanceOf(Date);
        expect(message.attachments.map((attachment) => attachment.kind)).toEqual(['ofx', 'pdf']);
    });

    it('discards attachments above the count and the size limits', async () => {
        expect((await readerWith({ INBOX_MAX_ATTACHMENTS: 1 }).read(sample())).attachments).toHaveLength(1);
        expect((await readerWith({ INBOX_MAX_ATTACHMENT_BYTES: 10 }).read(sample())).attachments).toEqual([]);
    });

    it('derives a Message-ID from the content when the header is missing', async () => {
        const raw: Buffer = Buffer.from('From: a@example.com\r\nSubject: oi\r\n\r\ncorpo\r\n');

        expect((await readerWith().read(raw)).messageId).toMatch(/^sha256:[0-9a-f]{64}$/);
    });

    it('refuses a message without a From address', async () => {
        await expect(readerWith().read(Buffer.from('Subject: sem remetente\r\n\r\ncorpo\r\n'))).rejects.toBeInstanceOf(
            InboxInvalidMessageError
        );
    });
});
