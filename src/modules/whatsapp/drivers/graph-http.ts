import type { ReadableStreamReadResult } from 'node:stream/web';
import { SafeParseReturnType, ZodType } from 'zod';
import { graphErrorOf } from '../domain/graph-error.mapper';

export type GraphRequest = {
    readonly method: 'GET' | 'POST';
    readonly path: string;
    readonly accessToken: string;
    readonly body?: unknown;
    readonly query?: Readonly<Record<string, string>>;
};

function joined(chunks: readonly Uint8Array[], total: number): Uint8Array {
    const bytes: Uint8Array = new Uint8Array(total);
    let offset: number = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
    }
    return bytes;
}

async function readLimited(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
    const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader();
    const chunks: Uint8Array[] = [];
    let total: number = 0;
    for (let read: ReadableStreamReadResult<Uint8Array> = await reader.read(); !read.done; read = await reader.read()) {
        total += read.value.length;
        if (total > maxBytes) {
            await reader.cancel();
            return null;
        }
        chunks.push(read.value);
    }
    return joined(chunks, total);
}

async function readJson(response: Response): Promise<unknown> {
    try {
        return await response.json();
    } catch {
        return null;
    }
}

export class GraphHttp {
    public constructor(
        private readonly baseUrl: string,
        private readonly version: string,
        private readonly timeoutMs: number
    ) {}

    public async request<T>(request: GraphRequest, schema: ZodType<T>): Promise<T> {
        const response: Response = await this.execute(request);
        const body: unknown = await readJson(response);
        if (!response.ok) {
            throw graphErrorOf(response.status, body);
        }
        const parsed: SafeParseReturnType<unknown, T> = schema.safeParse(body);
        if (!parsed.success) {
            throw graphErrorOf(null, null);
        }
        return parsed.data;
    }

    public async download(url: string, accessToken: string, maxBytes: number): Promise<Uint8Array | null> {
        const response: Response = await this.fetchMedia(url, accessToken);
        if (!response.ok || response.body === null) {
            throw graphErrorOf(response.status, null);
        }
        if (Number(response.headers.get('content-length') ?? '0') > maxBytes) {
            await response.body.cancel();
            return null;
        }
        try {
            return await readLimited(response.body, maxBytes);
        } catch {
            throw graphErrorOf(null, null);
        }
    }

    private async fetchMedia(url: string, accessToken: string): Promise<Response> {
        try {
            return await fetch(url, {
                method: 'GET',
                headers: { authorization: `Bearer ${accessToken}` },
                signal: AbortSignal.timeout(this.timeoutMs)
            });
        } catch {
            throw graphErrorOf(null, null);
        }
    }

    private async execute(request: GraphRequest): Promise<Response> {
        try {
            return await fetch(this.urlOf(request), {
                method: request.method,
                headers: {
                    accept: 'application/json',
                    authorization: `Bearer ${request.accessToken}`,
                    ...(request.body === undefined ? {} : { 'content-type': 'application/json' })
                },
                body: request.body === undefined ? undefined : JSON.stringify(request.body),
                redirect: 'manual',
                signal: AbortSignal.timeout(this.timeoutMs)
            });
        } catch {
            throw graphErrorOf(null, null);
        }
    }

    private urlOf(request: GraphRequest): string {
        const query: string = new URLSearchParams(request.query ?? {}).toString();
        const base: string = `${this.baseUrl}/${this.version}/${request.path.replace(/^\//, '')}`;
        return query === '' ? base : `${base}?${query}`;
    }
}
