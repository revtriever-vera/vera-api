import { describe, expect, it } from 'vitest';
import { attachmentKindOf, safeFileName } from './attachment-kind';

function bytes(text: string): Buffer {
    return Buffer.from(text, 'latin1');
}

describe('attachment kind', () => {
    it('detects PDF and images by content, whatever the name says', () => {
        expect(attachmentKindOf('fatura.txt', 'text/plain', bytes('%PDF-1.7 ...'))).toBe('pdf');
        expect(attachmentKindOf('a', 'application/octet-stream', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image');
        expect(attachmentKindOf('a', 'application/octet-stream', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image');
        expect(attachmentKindOf('a', '', bytes('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('image');
        expect(attachmentKindOf('a', '', bytes('\u0000\u0000\u0000\u0018ftypheic'))).toBe('image');
    });

    it('detects OFX by name, type or header, and CSV by name or type', () => {
        expect(attachmentKindOf('extrato.OFX', 'application/octet-stream', bytes('x'))).toBe('ofx');
        expect(attachmentKindOf('extrato', 'application/x-ofx', bytes('x'))).toBe('ofx');
        expect(attachmentKindOf('extrato', 'text/plain', bytes('OFXHEADER:100\nDATA:OFXSGML'))).toBe('ofx');
        expect(attachmentKindOf('lancamentos.csv', 'application/octet-stream', bytes('a;b'))).toBe('csv');
        expect(attachmentKindOf('lancamentos', 'text/csv', bytes('a;b'))).toBe('csv');
    });

    it('ignores anything else', () => {
        expect(attachmentKindOf('programa.exe', 'application/octet-stream', bytes('MZ'))).toBeNull();
        expect(attachmentKindOf('pagina.html', 'text/html', bytes('<html>'))).toBeNull();
    });

    it('keeps a safe file name and invents one when it is empty', () => {
        expect(safeFileName('../../etc/fatura\u0007.pdf', 0, 'pdf')).toBe('....etcfatura.pdf');
        expect(safeFileName(null, 2, 'ofx')).toBe('anexo-3.ofx');
        expect(safeFileName('   ', 0, 'image')).toBe('anexo-1.img');
    });
});
