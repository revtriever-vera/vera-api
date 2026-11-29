import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const MAX_ADDRESS_LENGTH: number = 320;
const ACCOUNT_NAME_MAX_LENGTH: number = 80;
const CONTROL_CHARACTERS: RegExp = /^[^\p{Cc}]*$/u;

const UNREADABLE_REASON_VALUES = [
    'no_transactions',
    'unreadable',
    'too_many_pages',
    'invalid_file',
    'model_unavailable',
    'password_protected',
    'unsupported',
    'empty'
] as const;

export const checkBodySchema = z
    .object({
        to: z
            .string()
            .trim()
            .min(1)
            .max(MAX_ADDRESS_LENGTH)
            .describe('Envelope recipient the e-mail was sent to (extrato+<code>@<domain>)'),
        from: z.string().trim().max(MAX_ADDRESS_LENGTH).describe('Envelope sender; informative only, the From header decides the sender'),
        rawSize: z.number().int().nonnegative().describe('Size in bytes of the raw message (RFC 822)')
    })
    .strict();

export const checkResultSchema = z.object({
    decision: z.enum(['accept', 'reject']).describe('accept: send the raw message to POST /inbound/email; reject: refuse it at SMTP'),
    reason: z
        .enum(['unknown_address', 'disabled', 'too_large', 'daily_limit'])
        .nullable()
        .describe('Why the recipient was refused; null when accepted')
});

export const receiveResultSchema = z.object({
    itemId: z.string().uuid().describe('Id of the stored item'),
    duplicate: z.boolean().describe('True when a message with the same Message-ID was already stored; nothing new was written')
});

export const addressViewSchema = z.object({
    address: z.string().describe('The e-mail address of the account; shown only here, never logged'),
    enabled: z.boolean().describe('Whether messages sent to the address are received'),
    createdAt: z.string().datetime().describe('When the address of the account was first created'),
    rotatedAt: z.string().datetime().nullable().describe('When the address was last replaced, null when never')
});

export const updateAddressBodySchema = z
    .object({ enabled: z.boolean().describe('True to receive messages sent to the address, false to refuse them') })
    .strict();

export const attachmentPreviewSchema = z.object({
    origin: z
        .enum(['model', 'file'])
        .describe('How the attachment was read: model by the language model (PDF or image), file directly (OFX or CSV)'),
    transactions: z.number().int().describe('Transactions read from the attachment'),
    periodStart: z.string().nullable().describe('First transaction date (YYYY-MM-DD), null when unknown'),
    periodEnd: z.string().nullable().describe('Last transaction date (YYYY-MM-DD), null when unknown'),
    currency: z.string().describe('ISO 4217 currency of the amounts'),
    inflowMinor: z.number().int().describe('Sum of the incoming amounts, in the minor unit of the currency'),
    outflowMinor: z.number().int().describe('Sum of the outgoing amounts, in the minor unit of the currency (positive)'),
    pagesNotRead: z.number().int().describe('Pages left out because the reading reached its cost ceiling'),
    institution: z.string().nullable().describe('Bank or card issuer the model found in the document, null when none'),
    suggestedAccountId: z.string().uuid().nullable().describe('Financial account of the account that matches the document, null when none'),
    alreadyImportedAt: z.string().nullable().describe('When the same file was already imported, null when never'),
    uncategorized: z
        .number()
        .int()
        .nullable()
        .describe('Outgoing transactions that the rules, the bank and the dictionary would leave without a category, null when unknown')
});

export const storedAttachmentReadingSchema = attachmentPreviewSchema
    .omit({ origin: true, uncategorized: true })
    .extend({ uncategorized: z.number().int().nullable().default(null), numberLast4: z.string().nullable().default(null) });

export const attachmentReadingSchema = z.object({
    status: z.enum(['ready', 'unreadable']).describe('ready: read, with the preview; unreadable: could not be read, see reason'),
    reason: z
        .enum(UNREADABLE_REASON_VALUES)
        .nullable()
        .describe(
            'Why the attachment could not be read: password_protected for a PDF with a password, unsupported for a file the Vera ' +
                'does not read, empty when it has no transaction; null when ready'
        ),
    preview: attachmentPreviewSchema.nullable().describe('What was read, null when unreadable')
});

export const itemAttachmentSchema = z.object({
    id: z.string().uuid().describe('Attachment id'),
    fileName: z.string().describe('File name as sent, sanitized'),
    kind: z.enum(['ofx', 'csv', 'pdf', 'image']).describe('Kind detected from the content'),
    sizeBytes: z.number().int().describe('Size of the attachment in bytes'),
    reading: attachmentReadingSchema.nullable().describe('Result of reading the attachment, null while it was not read')
});

export const inboxItemSchema = z.object({
    id: z.string().uuid().describe('Item id'),
    from: z.string().describe('Sender from the From header, lower case'),
    subject: z.string().nullable().describe('Subject of the message, null when empty'),
    sentAt: z.string().datetime().nullable().describe('Date header of the message, null when missing or invalid'),
    receivedAt: z.string().datetime().describe('When the Vera received the message'),
    senderStatus: z.enum(['known', 'new']).describe('known: login e-mail of a member or an accepted sender; new: anyone else'),
    status: z
        .enum(['received', 'ready', 'needs_permission', 'cap_reached', 'unreadable', 'new_sender', 'forwarding_confirmation', 'confirmed'])
        .describe(
            'received: stored, not read yet; ready: read, waiting for the person to check it; needs_permission: a PDF or image waits ' +
                'for the permission to be read by the model; cap_reached: the AI limit stopped the reading, read again with POST ' +
                '/spending/inbox/items/:id/read; unreadable: nothing could be read, see statusReason; new_sender: nothing is read ' +
                'until the sender is accepted; forwarding_confirmation: the Gmail forwarding confirmation, see forwardingCode; ' +
                'confirmed: saved as transactions'
        ),
    statusReason: z
        .enum(['attachments_permission_off', 'ai_consent_missing', 'monthly_cap', 'hourly_limit', ...UNREADABLE_REASON_VALUES])
        .nullable()
        .describe(
            'Why the item is in its status. needs_permission: attachments_permission_off (the account setting is off) or ' +
                'ai_consent_missing (the account did not accept sending data to the model); cap_reached: monthly_cap or ' +
                'hourly_limit; unreadable: the reason of the first attachment, or empty when nothing was attached and unsupported ' +
                'when only files the Vera does not read were attached; null otherwise'
        ),
    forwardingCode: z
        .string()
        .nullable()
        .describe('In forwarding_confirmation, the code to paste in Gmail; no link of the message is kept. Null otherwise'),
    confirmedAt: z.string().datetime().nullable().describe('When the item was saved as transactions, null while it was not'),
    expiresAt: z.string().datetime().describe('When the item and its attachments are deleted if nobody confirms it'),
    attachments: z.array(itemAttachmentSchema).describe('Kept attachments, without their content'),
    attachmentsDiscarded: z.number().int().describe('Attachments that were not kept (other kinds, too large or above the limit)')
});

export const inboxItemListSchema = z.object({ items: z.array(inboxItemSchema).describe('Open items, newest first') });

export const pendingCountSchema = z.object({
    count: z.number().int().describe('Open items that wait for the person: ready to check, from a new sender or a forwarding confirmation')
});

export const confirmBodySchema = z
    .object({
        accountId: z.string().uuid().optional().describe('Financial account that receives the transactions; the suggested one or another'),
        newAccountName: z
            .string()
            .trim()
            .min(1)
            .max(ACCOUNT_NAME_MAX_LENGTH)
            .regex(CONTROL_CHARACTERS)
            .optional()
            .describe('Name of a new account to create for the transactions; exclusive with accountId')
    })
    .strict()
    .refine(
        (body: { accountId?: string; newAccountName?: string }): boolean =>
            (body.accountId === undefined) !== (body.newAccountName === undefined),
        {
            message: 'send exactly one of accountId and newAccountName'
        }
    );

export const confirmedImportSchema = z.object({
    importId: z.string().uuid().describe('Statement import created; undo it with DELETE /spending/imports/:id'),
    accountId: z.string().uuid().describe('Financial account that received the transactions'),
    accountName: z.string().describe('Name of that account'),
    inserted: z.number().int().describe('New transactions'),
    duplicates: z.number().int().describe('Rows that were already there'),
    uncategorized: z.number().int().describe('Outgoing transactions of the import left without a category'),
    periodStart: z.string().nullable().describe('Oldest transaction date, YYYY-MM-DD'),
    periodEnd: z.string().nullable().describe('Newest transaction date, YYYY-MM-DD')
});

export const confirmResultSchema = z.object({
    item: inboxItemSchema.describe('The item, now confirmed and without attachments'),
    imports: z.array(confirmedImportSchema).describe('One import per attachment that was ready')
});

export const inboxSenderSchema = z.object({
    id: z.string().uuid().describe('Accepted sender id'),
    email: z.string().describe('E-mail of the sender, lower case'),
    acceptedAt: z.string().datetime().describe('When the sender was accepted')
});

export const inboxSenderListSchema = z.object({ senders: z.array(inboxSenderSchema).describe('Accepted senders, oldest first') });

export const senderIdParamSchema = z.object({ id: z.string().uuid().describe('Accepted sender id') }).strict();

export const itemExpiredPayloadSchema = z.object({ itemId: z.string().uuid() });

export const itemReceivedPayloadSchema = z.object({ itemId: z.string().uuid() });

export const itemIdParamSchema = z.object({ id: z.string().uuid().describe('Item id') }).strict();

export const inboxSettingsSchema = z.object({
    readAttachmentsWithModel: z
        .boolean()
        .describe('Whether PDFs and images that arrive by e-mail are read by the language model as soon as they arrive (default false)'),
    updatedAt: z.string().datetime().nullable().describe('When the setting last changed, null when never')
});

export const updateSettingsBodySchema = z
    .object({
        readAttachmentsWithModel: z
            .boolean()
            .describe(
                'True to let the language model read the PDFs and images that arrive by e-mail; their transaction descriptions go to the model'
            )
    })
    .strict();

export type CheckBody = z.infer<typeof checkBodySchema>;
export type CheckResult = z.infer<typeof checkResultSchema>;
export type ReceiveResult = z.infer<typeof receiveResultSchema>;
export type AddressView = z.infer<typeof addressViewSchema>;
export type InboxItemView = z.infer<typeof inboxItemSchema>;
export type AttachmentPreviewView = z.infer<typeof attachmentPreviewSchema>;
export type InboxItemList = z.infer<typeof inboxItemListSchema>;
export type StoredAttachmentReading = z.infer<typeof storedAttachmentReadingSchema>;
export type ItemAttachmentView = z.infer<typeof itemAttachmentSchema>;
export type AttachmentReadingView = z.infer<typeof attachmentReadingSchema>;
export type InboxSettingsView = z.infer<typeof inboxSettingsSchema>;
export type ItemIdParam = z.infer<typeof itemIdParamSchema>;
export type PendingCount = z.infer<typeof pendingCountSchema>;
export type ConfirmBody = z.infer<typeof confirmBodySchema>;
export type ConfirmResult = z.infer<typeof confirmResultSchema>;
export type ConfirmedImportView = z.infer<typeof confirmedImportSchema>;
export type InboxSenderView = z.infer<typeof inboxSenderSchema>;
export type InboxSenderList = z.infer<typeof inboxSenderListSchema>;

export class CheckBodyDto extends createZodDto(checkBodySchema) {}
export class UpdateAddressBodyDto extends createZodDto(updateAddressBodySchema) {}
export class UpdateSettingsBodyDto extends createZodDto(updateSettingsBodySchema) {}
export class ItemIdParamDto extends createZodDto(itemIdParamSchema) {}
export class SenderIdParamDto extends createZodDto(senderIdParamSchema) {}
export class ConfirmBodyDto extends createZodDto(confirmBodySchema) {}
