import { describe, expect, it, vi } from 'vitest';
import { buildFixture, Fixture } from '../../../../test/support/bank-connections-fakes';
import {
    MOCK_CONNECTOR_FOREIGN,
    MOCK_CONNECTOR_ITAU,
    MOCK_CONNECTOR_NON_OF,
    MOCK_CONNECTOR_NUBANK,
    MOCK_CONNECTOR_OFFLINE,
    MOCK_CONNECTOR_PJ,
    MOCK_CONNECTOR_SANDBOX
} from '../drivers/mock-malvo-client.driver';
import { MalvoAuthRejectedError, MalvoUnavailableError } from '../ports/malvo-client.errors';

describe('MalvoInstitutionsService', () => {
    it('lista só bancos PF do Brasil em Open Finance com logo proxy e disponibilidade, em cache e sem citar o fornecedor', async () => {
        const fixture: Fixture = buildFixture();
        const listConnectors = vi.spyOn(fixture.client, 'listConnectors');

        const first = await fixture.institutions.list();
        const second = await fixture.institutions.list();

        expect(listConnectors).toHaveBeenCalledTimes(1);
        expect(second).toEqual(first);
        expect(first.institutions.map((entry) => entry.id)).toEqual([
            MOCK_CONNECTOR_OFFLINE,
            MOCK_CONNECTOR_ITAU,
            MOCK_CONNECTOR_NUBANK
        ]);
        expect(first.institutions.find((entry) => entry.id === MOCK_CONNECTOR_NUBANK)).toEqual({
            id: MOCK_CONNECTOR_NUBANK,
            name: 'Nubank',
            logoUrl: expect.stringMatching(/^\/spending\/institution-logos\/[\w-]+\.sig-/) as string,
            availability: 'online'
        });
        expect(first.institutions.find((entry) => entry.id === MOCK_CONNECTOR_OFFLINE)?.availability).toBe('offline');
        const serialized: string = JSON.stringify(first).toLowerCase();
        expect(serialized).not.toContain('malvo');
        expect(serialized).not.toContain('pluggy');
        expect(serialized).not.toContain('logos.example');
    });

    it('inclui conectores de teste só quando MALVO_INCLUDE_SANDBOX=true e continua filtrando PJ, estrangeiros e não Open Finance', async () => {
        const fixture: Fixture = buildFixture({ config: { MALVO_INCLUDE_SANDBOX: true } });

        const list = await fixture.institutions.list();
        const ids: number[] = list.institutions.map((entry) => entry.id);

        expect(ids).toContain(MOCK_CONNECTOR_SANDBOX);
        expect(ids).not.toContain(MOCK_CONNECTOR_PJ);
        expect(ids).not.toContain(MOCK_CONNECTOR_FOREIGN);
        expect(ids).not.toContain(MOCK_CONNECTOR_NON_OF);
    });

    it('mapeia UNSTABLE, recusa offline com 503 institution_unavailable e desconhecido com 404 institution_not_found', async () => {
        const fixture: Fixture = buildFixture();
        fixture.mockDriver.registerConnectors([
            {
                id: 500,
                name: 'Banco Instável',
                institutionLogoUrl: null,
                country: 'BR',
                type: 'PERSONAL_BANK',
                isOpenFinance: true,
                isSandbox: false,
                healthStatus: 'UNSTABLE'
            },
            {
                id: 501,
                name: 'Banco Fora',
                institutionLogoUrl: null,
                country: 'BR',
                type: 'PERSONAL_BANK',
                isOpenFinance: true,
                isSandbox: false,
                healthStatus: 'OFFLINE'
            }
        ]);

        const list = await fixture.institutions.list();
        expect(list.institutions).toEqual([
            { id: 501, name: 'Banco Fora', logoUrl: null, availability: 'offline' },
            { id: 500, name: 'Banco Instável', logoUrl: null, availability: 'unstable' }
        ]);
        await expect(fixture.institutions.requireAvailable(500)).resolves.toMatchObject({ id: 500 });
        await expect(fixture.institutions.requireAvailable(501)).rejects.toMatchObject({
            code: 'connections.institution_unavailable',
            status: 503
        });
        await expect(fixture.institutions.requireAvailable(999)).rejects.toMatchObject({
            code: 'connections.institution_not_found',
            status: 404
        });
    });

    it('recarrega depois de invalidar, bloqueia em off e traduz falhas da Malvo sem envenenar o cache', async () => {
        const off: Fixture = buildFixture({ config: { MALVO_DRIVER: 'off' } });
        await expect(off.institutions.list()).rejects.toMatchObject({ code: 'connections.provider_disabled', status: 503 });

        const fixture: Fixture = buildFixture();
        const spy = vi
            .spyOn(fixture.client, 'listConnectors')
            .mockRejectedValueOnce(new MalvoUnavailableError('rate_limited', 429, 30))
            .mockRejectedValueOnce(new MalvoAuthRejectedError());

        await expect(fixture.institutions.list()).rejects.toMatchObject({
            code: 'connections.provider_unavailable',
            status: 503,
            retryAfterSeconds: 30
        });
        await expect(fixture.institutions.list()).rejects.toMatchObject({ code: 'connections.provider_unavailable', status: 503 });
        spy.mockRestore();

        const loaded = await fixture.institutions.list();
        expect(loaded.institutions.length).toBeGreaterThan(0);

        const spyAfter = vi.spyOn(fixture.client, 'listConnectors');
        fixture.institutions.invalidate();
        await fixture.institutions.list();
        expect(spyAfter).toHaveBeenCalledTimes(1);
    });
});
