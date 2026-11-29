import { SignedContent, signInbound } from '../src/modules/spending-inbox/services/inbound-signature.service';
import { buildQaStatementFiles } from './qa-statement-fixture-core';

const CRLF: string = '\r\n';
const BASE64_LINE: number = 76;
const MS_PER_SECOND: number = 1000;
const SAMPLE_PDF: string = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';

export interface SampleAttachment {
    readonly fileName: string;
    readonly contentType: string;
    readonly bytes: Buffer;
}

export interface SampleMessageOptions {
    readonly from: string;
    readonly to: string;
    readonly messageId: string;
    readonly subject: string;
    readonly attachments: readonly SampleAttachment[];
    readonly text?: string;
}

export interface SignedRequest {
    readonly headers: Record<string, string>;
    readonly body: Buffer;
}

function wrapped(bytes: Buffer): string {
    const encoded: string = bytes.toString('base64');
    const lines: string[] = [];
    for (let start: number = 0; start < encoded.length; start += BASE64_LINE) {
        lines.push(encoded.slice(start, start + BASE64_LINE));
    }
    return lines.join(CRLF);
}

function partOf(boundary: string, attachment: SampleAttachment): string {
    return [
        `--${boundary}`,
        `Content-Type: ${attachment.contentType}; name="${attachment.fileName}"`,
        `Content-Disposition: attachment; filename="${attachment.fileName}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapped(attachment.bytes)
    ].join(CRLF);
}

export function sampleAttachments(today: string): SampleAttachment[] {
    return [
        { fileName: 'extrato-vera-qa.ofx', contentType: 'application/x-ofx', bytes: buildQaStatementFiles(today).ofx },
        { fileName: 'fatura-vera-qa.pdf', contentType: 'application/pdf', bytes: Buffer.from(SAMPLE_PDF, 'latin1') }
    ];
}

function headOf(options: SampleMessageOptions, boundary: string): string[] {
    return [
        `From: ${options.from}`,
        `To: ${options.to}`,
        `Subject: ${options.subject}`,
        `Date: ${new Date().toUTCString()}`,
        `Message-ID: <${options.messageId}>`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        ''
    ];
}

export function buildMessage(options: SampleMessageOptions): Buffer {
    const boundary: string = `vera-${options.messageId.replace(/[^a-z0-9]/gi, '')}`;
    const body: string[] = [
        `--${boundary}`,
        'Content-Type: text/plain; charset=utf-8',
        '',
        options.text ?? 'Segue o extrato. https://exemplo.invalid/nao-siga',
        ...options.attachments.map((attachment: SampleAttachment): string => partOf(boundary, attachment)),
        `--${boundary}--`,
        ''
    ];
    return Buffer.from([...headOf(options, boundary), ...body].join(CRLF), 'utf8');
}

function signatureHeader(secret: string, now: Date, content: SignedContent): string {
    const timestamp: number = Math.floor(now.getTime() / MS_PER_SECOND);
    return `t=${String(timestamp)},v1=${signInbound(secret, timestamp, content)}`;
}

export function signedCheck(secret: string, to: string, from: string, rawSize: number, now: Date): SignedRequest {
    const body: Buffer = Buffer.from(JSON.stringify({ to, from, rawSize }), 'utf8');
    return { body, headers: { 'content-type': 'application/json', 'x-vera-signature': signatureHeader(secret, now, { body }) } };
}

export function signedReceive(secret: string, recipient: string, raw: Buffer, now: Date): SignedRequest {
    return {
        body: raw,
        headers: {
            'content-type': 'message/rfc822',
            'x-vera-recipient': recipient,
            'x-vera-signature': signatureHeader(secret, now, { recipient, body: raw })
        }
    };
}
