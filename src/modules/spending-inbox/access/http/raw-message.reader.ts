import { Readable } from 'node:stream';
import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { InboxMessageTooLargeError } from '../../domain/spending-inbox.errors';

class CappedCollector {
    private readonly chunks: Buffer[] = [];
    private total: number = 0;

    public constructor(
        private readonly stream: Readable,
        private readonly limit: number,
        private readonly resolve: (body: Buffer) => void,
        private readonly reject: (error: unknown) => void
    ) {}

    public start(): void {
        this.stream.on('data', this.onData);
        this.stream.on('end', this.onEnd);
        this.stream.on('error', this.onError);
    }

    private readonly onData = (chunk: Buffer): void => {
        this.total += chunk.length;
        this.chunks.push(chunk);
        if (this.total > this.limit) {
            this.stop();
            this.stream.pause();
            this.chunks.length = 0;
            this.reject(new InboxMessageTooLargeError(this.limit));
        }
    };

    private readonly onEnd = (): void => {
        this.stop();
        this.resolve(Buffer.concat(this.chunks));
    };

    private readonly onError = (error: Error): void => {
        this.stop();
        this.reject(error);
    };

    private stop(): void {
        this.stream.off('data', this.onData);
        this.stream.off('end', this.onEnd);
        this.stream.off('error', this.onError);
    }
}

export function readCapped(stream: Readable, limit: number): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
        new CappedCollector(stream, limit, resolve, reject).start();
    });
}

function declaredLength(request: Request): number | null {
    const value: number = Number(request.headers['content-length']);
    return Number.isFinite(value) ? value : null;
}

export async function readRawMessage(request: RawBodyRequest<Request>, limit: number): Promise<Buffer> {
    if ((declaredLength(request) ?? 0) > limit) {
        throw new InboxMessageTooLargeError(limit);
    }
    if (request.rawBody !== undefined) {
        if (request.rawBody.length > limit) {
            throw new InboxMessageTooLargeError(limit);
        }
        return request.rawBody;
    }
    return readCapped(request, limit);
}

export function headerOf(request: Request, name: string): string | null {
    const value: string | string[] | undefined = request.headers[name];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}
