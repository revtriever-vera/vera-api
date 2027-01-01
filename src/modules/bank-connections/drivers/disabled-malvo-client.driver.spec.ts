import { describe, expect, it } from 'vitest';
import { TaxpayerCpf } from '../domain/cpf';
import { DisabledMalvoClientDriver } from './disabled-malvo-client.driver';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

describe('DisabledMalvoClientDriver', () => {
    const driver: DisabledMalvoClientDriver = new DisabledMalvoClientDriver();
    const session: MalvoSession = new MalvoSession('key');

    it('recusa qualquer chamada com connections.provider_disabled (503)', async () => {
        await expect(driver.authenticate(new MalvoCredentialsPlain('id', 'secret'))).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(driver.listConnectors(session, { includeSandbox: false })).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(
            driver.createItem(session, {
                connectorId: 612,
                cpf: TaxpayerCpf.parse('52998224725'),
                clientUserId: 'conn-1',
                oauthRedirectUri: null,
                webhookUrl: null
            })
        ).rejects.toMatchObject({ code: 'connections.provider_disabled', status: 503 });
        await expect(driver.reauthorizeItem(session, 'item-1', null)).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(driver.deleteItem(session, 'item-1')).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(driver.getItem(session, 'item-1')).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(driver.listAccounts(session, 'item-1')).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
        await expect(
            driver.listTransactions(session, { accountId: 'acc-1', from: '2026-01-01', to: '2026-01-31', cursor: null })
        ).rejects.toMatchObject({
            code: 'connections.provider_disabled',
            status: 503
        });
    });
});
