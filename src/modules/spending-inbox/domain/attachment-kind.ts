import { ATTACHMENT_KINDS, AttachmentKind } from './spending-inbox.types';

const HEAD_BYTES: number = 1024;
const PDF_MAGIC: string = '%PDF-';
const PNG_MAGIC: readonly number[] = [0x89, 0x50, 0x4e, 0x47];
const JPEG_MAGIC: readonly number[] = [0xff, 0xd8, 0xff];
const HEIF_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'heif', 'mif1', 'msf1', 'hevc']);
const OFX_MARKERS: readonly string[] = ['OFXHEADER', '<OFX>'];
const CSV_TYPES: ReadonlySet<string> = new Set(['text/csv', 'application/csv', 'text/comma-separated-values']);

function startsWith(bytes: Uint8Array, magic: readonly number[], offset: number = 0): boolean {
    return magic.every((value: number, index: number): boolean => bytes[offset + index] === value);
}

function asciiAt(bytes: Uint8Array, start: number, length: number): string {
    return Buffer.from(bytes.subarray(start, start + length)).toString('latin1');
}

function isImage(bytes: Uint8Array): boolean {
    if (startsWith(bytes, PNG_MAGIC) || startsWith(bytes, JPEG_MAGIC)) {
        return true;
    }
    if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') {
        return true;
    }
    return asciiAt(bytes, 4, 4) === 'ftyp' && HEIF_BRANDS.has(asciiAt(bytes, 8, 4));
}

function extensionOf(fileName: string): string {
    const dot: number = fileName.lastIndexOf('.');
    return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

function isOfx(fileName: string, mimeType: string, bytes: Uint8Array): boolean {
    const extension: string = extensionOf(fileName);
    if (extension === 'ofx' || extension === 'qfx' || mimeType.includes('ofx')) {
        return true;
    }
    const head: string = asciiAt(bytes, 0, HEAD_BYTES).toUpperCase();
    return OFX_MARKERS.some((marker: string): boolean => head.includes(marker));
}

export function attachmentKindOf(fileName: string, mimeType: string, bytes: Uint8Array): AttachmentKind | null {
    const type: string = mimeType.toLowerCase();
    if (asciiAt(bytes, 0, PDF_MAGIC.length) === PDF_MAGIC) {
        return ATTACHMENT_KINDS.pdf;
    }
    if (isImage(bytes)) {
        return ATTACHMENT_KINDS.image;
    }
    if (isOfx(fileName, type, bytes)) {
        return ATTACHMENT_KINDS.ofx;
    }
    return extensionOf(fileName) === 'csv' || CSV_TYPES.has(type) ? ATTACHMENT_KINDS.csv : null;
}

const MAX_FILE_NAME: number = 200;
const FIRST_PRINTABLE: number = 32;
const DELETE_CHAR: number = 127;
const SEPARATORS: ReadonlySet<string> = new Set(['/', '\\']);

function isSafeChar(char: string): boolean {
    const code: number = char.codePointAt(0) ?? 0;
    return code >= FIRST_PRINTABLE && code !== DELETE_CHAR && !SEPARATORS.has(char);
}

function fallbackExtension(kind: AttachmentKind): string {
    return kind === ATTACHMENT_KINDS.image ? 'img' : kind;
}

export function safeFileName(raw: string | null, position: number, kind: AttachmentKind): string {
    const cleaned: string = Array.from(raw ?? '')
        .filter(isSafeChar)
        .join('')
        .trim()
        .slice(-MAX_FILE_NAME);
    return cleaned.length > 0 ? cleaned : `anexo-${String(position + 1)}.${fallbackExtension(kind)}`;
}
