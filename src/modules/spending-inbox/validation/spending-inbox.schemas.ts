import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const MAX_ADDRESS_LENGTH: number = 320;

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

export const itemAttachmentSchema = z.object({
    id: z.string().uuid().describe('Attachment id'),
    fileName: z.string().describe('File name as sent, sanitized'),
    kind: z.enum(['ofx', 'csv', 'pdf', 'image']).describe('Kind detected from the content'),
    sizeBytes: z.number().int().describe('Size of the attachment in bytes')
});

export const inboxItemSchema = z.object({
    id: z.string().uuid().describe('Item id'),
    from: z.string().describe('Sender from the From header, lower case'),
    subject: z.string().nullable().describe('Subject of the message, null when empty'),
    sentAt: z.string().datetime().nullable().describe('Date header of the message, null when missing or invalid'),
    receivedAt: z.string().datetime().describe('When the Vera received the message'),
    senderStatus: z.enum(['known', 'new']).describe('known: login e-mail of a member or an accepted sender; new: anyone else'),
    status: z.enum(['received']).describe('Situation of the item'),
    expiresAt: z.string().datetime().describe('When the item and its attachments are deleted if nobody confirms it'),
    attachments: z.array(itemAttachmentSchema).describe('Kept attachments, without their content'),
    attachmentsDiscarded: z.number().int().describe('Attachments that were not kept (other kinds, too large or above the limit)')
});

export const inboxItemListSchema = z.object({ items: z.array(inboxItemSchema).describe('Open items, newest first') });

export const itemExpiredPayloadSchema = z.object({ itemId: z.string().uuid() });

export type CheckBody = z.infer<typeof checkBodySchema>;
export type CheckResult = z.infer<typeof checkResultSchema>;
export type ReceiveResult = z.infer<typeof receiveResultSchema>;
export type AddressView = z.infer<typeof addressViewSchema>;
export type InboxItemView = z.infer<typeof inboxItemSchema>;
export type InboxItemList = z.infer<typeof inboxItemListSchema>;

export class CheckBodyDto extends createZodDto(checkBodySchema) {}
export class UpdateAddressBodyDto extends createZodDto(updateAddressBodySchema) {}
