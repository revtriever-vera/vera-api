import { Readable } from 'node:stream';
import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { InboxMessageTooLargeError } from '../../domain/spending-inbox.errors';
import { readCapped, readRawMessage } from './raw-message.reader';

function counted(chunks: number, size: number): { readonly stream: Readable; readonly pulled: () => number } {
    let pulled: number = 0;
    const stream: Readable = new Readable({
        highWaterMark: size,
        read(): void {
            pulled += 1;
            this.push(pulled > chunks ? null : Buffer.alloc(size, 0x61));
        }
    });
    return { stream, pulled: () => pulled };
}

describe('raw message reader', () => {
    it('reads a body within the limit', async () => {
        const { stream } = counted(3, 10);

        await expect(readCapped(stream, 30)).resolves.toHaveLength(30);
    });

    it('stops pulling the body as soon as it passes the limit', async () => {
        const { stream, pulled } = counted(1000, 1024);

        await expect(readCapped(stream, 4096)).rejects.toBeInstanceOf(InboxMessageTooLargeError);
        await new Promise((resolve) => setImmediate(resolve));

        expect(stream.isPaused()).toBe(true);
        expect(pulled()).toBeLessThan(20);
    });

    it('refuses by Content-Length without touching the stream', async () => {
        const { stream, pulled } = counted(10, 10);
        const request = Object.assign(stream, { headers: { 'content-length': '101' } }) as unknown as RawBodyRequest<Request>;

        await expect(readRawMessage(request, 100)).rejects.toBeInstanceOf(InboxMessageTooLargeError);
        expect(pulled()).toBe(0);
    });
});
