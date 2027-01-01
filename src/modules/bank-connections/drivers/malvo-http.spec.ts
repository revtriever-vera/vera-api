import { afterEach, describe, expect, it, vi } from 'vitest';
import { MalvoAuthRejectedError, MalvoNotFoundError, MalvoRequestRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoHttp } from './malvo-http';

function respond(status: number, body: unknown = {}, headers: Record<string, string> = {}): Response {
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

describe('MalvoHttp', () => {
    const http: MalvoHttp = new MalvoHttp('https://malvo.invalid', '/auth', 500);

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('expõe postAuth, get, post, patch e delete', () => {
        const methods: string[] = Object.getOwnPropertyNames(MalvoHttp.prototype).filter((name: string): boolean => name !== 'constructor');

        expect(methods.sort()).toEqual(['delete', 'get', 'patch', 'post', 'postAuth']);
    });

    it('envia JSON com X-API-KEY em post e patch, aceita 204 em delete e classifica erros de escrita sem vazar corpo', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi
            .fn()
            .mockResolvedValueOnce(respond(201, { id: 'i1' }))
            .mockResolvedValueOnce(respond(200, { id: 'i1' }))
            .mockResolvedValueOnce(respond(204))
            .mockResolvedValueOnce(respond(400, { secret: 'corpo-que-nao-pode-vazar' }))
            .mockResolvedValueOnce(respond(422, { secret: 'corpo-que-nao-pode-vazar' }))
            .mockResolvedValueOnce(respond(401))
            .mockResolvedValueOnce(respond(403))
            .mockResolvedValueOnce(respond(404));
        vi.stubGlobal('fetch', fetchMock);

        expect(await http.post('/items', 'key-1', { connectorId: 7 })).toEqual({ id: 'i1' });
        expect(await http.patch('/items/i1', 'key-1', { reconsent: true })).toEqual({ id: 'i1' });
        await expect(http.delete('/items/i1', 'key-1')).resolves.toBeUndefined();

        const badRequest: unknown = await http.post('/items', 'key-1', {}).catch((error: unknown) => error);
        expect(badRequest).toBeInstanceOf(MalvoRequestRejectedError);
        expect(badRequest).toMatchObject({ httpStatus: 400 });
        expect(JSON.stringify(badRequest)).not.toContain('corpo-que-nao-pode-vazar');
        await expect(http.patch('/items/i1', 'key-1', {})).rejects.toMatchObject({ name: 'MalvoRequestRejectedError', httpStatus: 422 });
        await expect(http.post('/items', 'key-1', {})).rejects.toBeInstanceOf(MalvoAuthRejectedError);
        await expect(http.post('/items', 'key-1', {})).rejects.toBeInstanceOf(MalvoAuthRejectedError);
        await expect(http.delete('/items/i1', 'key-1')).rejects.toBeInstanceOf(MalvoNotFoundError);

        const [, postInit] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(postInit.method).toBe('POST');
        expect(postInit.headers).toMatchObject({ 'X-API-KEY': 'key-1', 'content-type': 'application/json' });
        const [, patchInit] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(patchInit.method).toBe('PATCH');
        const [, deleteInit] = fetchMock.mock.calls[2] as [string, RequestInit];
        expect(deleteInit.method).toBe('DELETE');
    });

    it('envia o JSON das credenciais em POST /auth e o X-API-KEY nas leituras', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => Promise.resolve(respond(200, { ok: true })));
        vi.stubGlobal('fetch', fetchMock);

        await http.postAuth({ clientId: 'id', clientSecret: 'secret' });
        await http.get('/items/abc', 'key-1');

        const [authUrl, authInit] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(authUrl).toBe('https://malvo.invalid/auth');
        expect(authInit.method).toBe('POST');
        expect(JSON.parse(authInit.body as string)).toEqual({ clientId: 'id', clientSecret: 'secret' });
        const [itemUrl, itemInit] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(itemUrl).toBe('https://malvo.invalid/items/abc');
        expect(itemInit.method).toBe('GET');
        expect(itemInit.headers).toMatchObject({ 'X-API-KEY': 'key-1' });
        expect(itemInit.body).toBeUndefined();
    });

    it.each([400, 401, 403])('trata %i em /auth como credencial recusada', async (status) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(status, { message: 'corpo-que-nao-pode-vazar' })));

        await expect(http.postAuth({ clientId: 'id', clientSecret: 's' })).rejects.toBeInstanceOf(MalvoAuthRejectedError);
    });

    it('trata 401 e 403 numa leitura como falha de autenticação da instalação e só 404 como não encontrado', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValueOnce(respond(401)).mockResolvedValueOnce(respond(403)).mockResolvedValueOnce(respond(404))
        );

        await expect(http.get('/items/x', 'k')).rejects.toBeInstanceOf(MalvoAuthRejectedError);
        await expect(http.get('/items/x', 'k')).rejects.toBeInstanceOf(MalvoAuthRejectedError);
        await expect(http.get('/items/x', 'k')).rejects.toBeInstanceOf(MalvoNotFoundError);
    });

    it('lê o Retry-After do 429 e usa 60 quando falta', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(respond(429, {}, { 'retry-after': '17' }))
                .mockResolvedValueOnce(respond(429))
                .mockResolvedValueOnce(respond(429, {}, { 'retry-after': 'amanhã' }))
        );

        await expect(http.get('/x', 'k')).rejects.toMatchObject({ reason: 'rate_limited', httpStatus: 429, retryAfterSeconds: 17 });
        await expect(http.get('/x', 'k')).rejects.toMatchObject({ retryAfterSeconds: 60 });
        await expect(http.get('/x', 'k')).rejects.toMatchObject({ retryAfterSeconds: 60 });
    });

    it('classifica 5xx e os demais status como indisponibilidade neutra, sem o corpo', async () => {
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(respond(503, { secret: 'corpo-que-nao-pode-vazar' }, { 'retry-after': '5' }))
                .mockResolvedValueOnce(respond(500))
                .mockResolvedValueOnce(respond(418))
        );

        const server: unknown = await http.get('/x', 'k').catch((error: unknown) => error);
        expect(server).toBeInstanceOf(MalvoUnavailableError);
        expect(server).toMatchObject({ reason: 'server_error', httpStatus: 503, retryAfterSeconds: 5 });
        expect(JSON.stringify(server)).not.toContain('corpo-que-nao-pode-vazar');
        expect((server as Error).message).not.toContain('corpo-que-nao-pode-vazar');
        await expect(http.get('/x', 'k')).rejects.toMatchObject({ reason: 'server_error', retryAfterSeconds: null });
        await expect(http.get('/x', 'k')).rejects.toMatchObject({ reason: 'unexpected_status', httpStatus: 418 });
    });

    it('distingue timeout de rede fora do ar e não repete a URL no erro', async () => {
        const timeout: Error = Object.assign(new Error('aborted'), { name: 'TimeoutError' });
        vi.stubGlobal(
            'fetch',
            vi.fn().mockRejectedValueOnce(timeout).mockRejectedValueOnce(new Error('connect ECONNREFUSED https://malvo.invalid/x?token=1'))
        );

        await expect(http.get('/x', 'k')).rejects.toMatchObject({ reason: 'timeout', httpStatus: null });
        const unreachable: unknown = await http.get('/x?token=1', 'k').catch((error: unknown) => error);
        expect(unreachable).toMatchObject({ reason: 'unreachable', httpStatus: null });
        expect((unreachable as Error).message).not.toContain('token');
    });

    it('trata resposta que não é JSON como formato inválido e TimeoutError na leitura do corpo como timeout', async () => {
        const stalledResponse: Response = {
            ok: true,
            status: 201,
            json: () => Promise.reject(Object.assign(new Error('body timeout'), { name: 'TimeoutError' }))
        } as unknown as Response;
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(new Response('<html>', { status: 200 }))
                .mockResolvedValueOnce(stalledResponse)
        );

        await expect(http.get('/x', 'k')).rejects.toMatchObject({ reason: 'format_invalid', httpStatus: 200 });
        await expect(http.post('/items', 'k', {})).rejects.toMatchObject({ reason: 'timeout', httpStatus: 201 });
    });

    it('aplica o timeout configurado ao fetch', async () => {
        const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => Promise.resolve(respond(200)));
        vi.stubGlobal('fetch', fetchMock);

        await http.get('/x', 'k');

        const init: RequestInit = (fetchMock.mock.calls[0] as [string, RequestInit])[1];
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });
});
