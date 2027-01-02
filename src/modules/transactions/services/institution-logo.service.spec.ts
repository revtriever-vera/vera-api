import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeIssuerDirectory } from '../../../../test/support/issuer-directory';
import { InstitutionLogoService, INSTITUTION_LOGO_PATH_PREFIX } from './institution-logo.service';

const LOGO_URL: string = 'https://cdn.example/connectors/nubank.png';

function build(): InstitutionLogoService {
    return new InstitutionLogoService({ sha256Hex: (value: string): string => `sig${String(value.length)}` }, makeIssuerDirectory());
}

function tokenOf(path: string | null): string {
    return (path ?? '').slice(INSTITUTION_LOGO_PATH_PREFIX.length);
}

function imageResponse(type: string = 'image/png', bytes: number = 4): Response {
    return new Response(new Uint8Array(bytes).fill(1), { status: 200, headers: { 'content-type': type } });
}

describe('InstitutionLogoService', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('devolve um caminho assinado da própria API e nunca a URL de terceiros', () => {
        const path: string | null = build().pathFor(LOGO_URL, null);

        expect(path).toMatch(/^\/spending\/institution-logos\/[\w-]+\.sig\d+$/);
        expect(path).not.toContain('cdn.example');
    });

    it('não monta caminho para logo ausente, sem https ou com credenciais', () => {
        const service: InstitutionLogoService = build();

        expect(service.pathFor(null, null)).toBeNull();
        expect(service.pathFor('http://cdn.example/a.png', null)).toBeNull();
        expect(service.pathFor('https://user:pass@cdn.example/a.png', null)).toBeNull();
        expect(service.pathFor('not a url', null)).toBeNull();
    });

    it('busca a imagem uma vez e serve as próximas do cache', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(imageResponse()));
        const service: InstitutionLogoService = build();
        const token: string = tokenOf(service.pathFor(LOGO_URL, 'Nubank'));

        const first = await service.load(token);
        const second = await service.load(token);

        expect(first.contentType).toBe('image/png');
        expect(second.content).toHaveLength(4);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
    });

    it('recusa token com assinatura errada sem chamar a rede', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');
        const service: InstitutionLogoService = build();
        const forged: string = `${Buffer.from('https://evil.example/x.png').toString('base64url')}.sig0`;

        await expect(service.load(forged)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        await expect(service.load('sem-ponto')).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        await expect(service.load('a.b.c')).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('recusa host que é IP ou localhost mesmo com assinatura válida', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');
        const service: InstitutionLogoService = build();

        for (const url of ['https://127.0.0.1/a.png', 'https://localhost/a.png']) {
            const body = Buffer.from(url).toString('base64url');
            expect(service.pathFor(url, null)).toBeNull();
            await expect(service.load(`${body}.sig${String(body.length)}`)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        }
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('recusa resposta que não é imagem rasterizada, é grande demais ou falhou, e lembra a falha', async () => {
        const fetchMock = vi
            .spyOn(globalThis, 'fetch')
            .mockImplementationOnce(() => Promise.resolve(imageResponse('image/svg+xml')))
            .mockImplementationOnce(() => Promise.resolve(imageResponse('image/png', 600 * 1024)))
            .mockImplementationOnce(() => Promise.reject(new Error('timeout')));
        const service: InstitutionLogoService = build();

        for (const url of ['https://a.example/1.svg', 'https://a.example/2.png', 'https://a.example/3.png']) {
            const token: string = tokenOf(service.pathFor(url, null));
            await expect(service.load(token)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
            await expect(service.load(token)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        }
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([
        ['BB', 'banco-do-brasil'],
        ['Bradesco', 'bradesco'],
        ['C6', 'c6-bank'],
        ['CAIXA', 'caixa-economica-federal'],
        ['Inter', 'banco-inter'],
        ['itau', 'itau-unibanco'],
        ['Nubank', 'nu-financeira'],
        ['Santander', 'santander']
    ])('serves the official %s image without contacting the provider', async (bank, id) => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');
        const service = build();
        const token = tokenOf(service.pathFor(null, bank));
        expect(token).toBe(id);
        const image = await service.load(token);
        expect(fetchMock).not.toHaveBeenCalled();
        if (bank === 'Bradesco') {
            expect(image.contentType).toBe('image/png');
            expect([...image.content.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
            return;
        }
        expect(image.contentType).toBe('image/svg+xml');
        expect(image.content.toString()).toMatch(/^<svg /);
        expect(image.content.toString()).not.toMatch(/<script|<foreignObject|onload=|href=/i);
    });

    it('only allows catalog ids, never paths, filenames, inherited properties or partial bank matches', async () => {
        const service = build();
        expect(service.pathFor(null, 'Banco')).toBeNull();
        expect(service.pathFor(null, 'Banco Pan')).toBeNull();
        for (const token of ['../itau.svg', 'itau.svg', 'constructor', '__proto__', 'banco-pan']) {
            await expect(service.load(token)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        }
    });

    it('falls back to the signed bank on a provider miss, without caching one bank for another', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(imageResponse('image/svg+xml'));
        const service = build();
        const nubank = tokenOf(service.pathFor(LOGO_URL, 'Nubank'));
        const bradesco = tokenOf(service.pathFor(LOGO_URL, 'Bradesco'));
        const unknown = tokenOf(service.pathFor(LOGO_URL, null));
        expect(await service.load(nubank)).toEqual(await service.load('nu-financeira'));
        expect(await service.load(bradesco)).toEqual(await service.load('bradesco'));
        await expect(service.load(unknown)).rejects.toMatchObject({ code: 'transactions.logo_not_found' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(service.pathFor(LOGO_URL, null)).toBeNull();
        expect(service.pathFor(LOGO_URL, 'Nubank')).toBe(service.pathFor(null, 'Nubank'));
    });
});
