import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { InboxMessageTooLargeError } from '../../domain/spending-inbox.errors';

async function drainCapped(request: Request, limit: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total: number = 0;
    for await (const chunk of request as AsyncIterable<Buffer>) {
        total += chunk.length;
        if (total <= limit) {
            chunks.push(chunk);
        }
    }
    if (total > limit) {
        throw new InboxMessageTooLargeError(limit);
    }
    return Buffer.concat(chunks);
}

export async function readRawMessage(request: RawBodyRequest<Request>, limit: number): Promise<Buffer> {
    if (request.rawBody !== undefined) {
        if (request.rawBody.length > limit) {
            throw new InboxMessageTooLargeError(limit);
        }
        return request.rawBody;
    }
    return drainCapped(request, limit);
}

export function headerOf(request: Request, name: string): string | null {
    const value: string | string[] | undefined = request.headers[name];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}
