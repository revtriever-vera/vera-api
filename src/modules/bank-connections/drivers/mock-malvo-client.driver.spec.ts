import { describe, expect, it } from 'vitest';
import { SpendingDatasetService } from '../../transactions/services/spending-dataset.service';
import { BankConnectionsSettings, parseBankConnectionsConfig } from '../config/bank-connections.config';
import { TaxpayerCpf } from '../domain/cpf';
import { MalvoAccount, MalvoTransaction, MalvoTransactionPage } from '../ports/malvo-client.port';
import {
    MOCK_CONNECTOR_NUBANK,
    MOCK_CONNECTOR_SANDBOX,
    MOCK_INVALID_SECRET,
    MOCK_ITEM_ITAU,
    MOCK_ITEM_LOGIN_ERROR,
    MOCK_ITEM_NOT_FOUND,
    MOCK_ITEM_NUBANK,
    MOCK_PAGE_SIZE,
    MOCK_UNAVAILABLE_SECRET,
    MockMalvoClientDriver
} from './mock-malvo-client.driver';
import { MalvoCredentialsPlain, MalvoSession } from './malvo-session';

const CLIENT_ID: string = '3f9a1b2c-4d5e-4f60-8a9b-c2e1d3f4a5b6';
const SESSION: MalvoSession = new MalvoSession('mock-api-key');
const ALL_FROM: string = '2000-01-01';
const ALL_TO: string = '2999-12-31';

function driverOf(overrides: Partial<BankConnectionsSettings> = {}): MockMalvoClientDriver {
    const base: BankConnectionsSettings = parseBankConnectionsConfig({ IS_LOCAL: 'true' });
    return new MockMalvoClientDriver({ ...base, ...overrides }, new SpendingDatasetService());
}

async function allTransactions(driver: MockMalvoClientDriver, accountId: string): Promise<MalvoTransaction[]> {
    const collected: MalvoTransaction[] = [];
    let cursor: string | null = null;
    do {
        const page: MalvoTransactionPage = await driver.listTransactions(SESSION, { accountId, from: ALL_FROM, to: ALL_TO, cursor });
        collected.push(...page.items);
        cursor = page.next;
    } while (cursor !== null);
    return collected;
}

describe('MockMalvoClientDriver', () => {
    it('aceita credenciais válidas e recusa o segredo de teste inválido com 401', async () => {
        const driver: MockMalvoClientDriver = driverOf();

        await expect(driver.authenticate(new MalvoCredentialsPlain(CLIENT_ID, 'qualquer-segredo-valido'))).resolves.toBeInstanceOf(
            MalvoSession
        );
        await expect(driver.authenticate(new MalvoCredentialsPlain(CLIENT_ID, MOCK_INVALID_SECRET))).rejects.toMatchObject({
            name: 'MalvoAuthRejectedError'
        });
    });

    it('simula a Malvo fora do ar com o segredo de indisponibilidade', async () => {
        await expect(driverOf().authenticate(new MalvoCredentialsPlain(CLIENT_ID, MOCK_UNAVAILABLE_SECRET))).rejects.toMatchObject({
            name: 'MalvoUnavailableError',
            httpStatus: 503
        });
    });

    it('MOCK_MALVO_FORCE_401 derruba toda autenticação', async () => {
        await expect(
            driverOf({ MOCK_MALVO_FORCE_401: true }).authenticate(new MalvoCredentialsPlain(CLIENT_ID, 'segredo-valido-1234'))
        ).rejects.toMatchObject({ name: 'MalvoAuthRejectedError' });
    });

    it('devolve os itens do mock com clientUserId vinculado e nulo para ausente ou revogado', async () => {
        const driver: MockMalvoClientDriver = driverOf({ MOCK_MALVO_REVOKED_ITEMS: [MOCK_ITEM_ITAU] });
        driver.bindOwner(MOCK_ITEM_NUBANK, 'conn-nubank');

        expect(await driver.getItem(SESSION, MOCK_ITEM_NUBANK)).toMatchObject({
            id: MOCK_ITEM_NUBANK,
            clientUserId: 'conn-nubank',
            connectorName: 'Nubank',
            institutionLogoUrl: 'https://logos.example/connectors/nubank.png',
            status: 'UPDATED'
        });
        expect(await driver.getItem(SESSION, MOCK_ITEM_LOGIN_ERROR)).toMatchObject({
            clientUserId: null,
            status: 'LOGIN_ERROR',
            executionStatus: 'LOGIN_ERROR'
        });
        expect(await driver.getItem(SESSION, MOCK_ITEM_NOT_FOUND)).toBeNull();
        expect(await driver.getItem(SESSION, MOCK_ITEM_ITAU)).toBeNull();
        expect(await driver.getItem(SESSION, '11111111-1111-4111-8111-111111111111')).toBeNull();
        expect(await driverOf().getItem(SESSION, MOCK_ITEM_ITAU.toUpperCase())).toMatchObject({ connectorName: 'Itaú' });
    });

    it('permite registrar item customizado com contas, transações e status próprios e limpar no reset', async () => {
        const driver: MockMalvoClientDriver = driverOf();
        const customTx: MalvoTransaction = {
            id: 'tx-custom-1',
            accountId: 'acc-custom',
            date: '2026-10-01',
            description: 'COMPRA CUSTOM',
            descriptionRaw: null,
            amount: -10,
            currencyCode: 'BRL',
            amountInAccountCurrency: null,
            status: 'POSTED',
            categoryId: null,
            paymentData: null,
            merchant: null,
            installmentNumber: null,
            installmentTotal: null
        };
        driver.registerItem({
            id: 'item-custom',
            clientUserId: 'conn-custom',
            status: 'CREATING',
            executionStatus: 'CREATED',
            connectorName: 'Banco Custom',
            institutionLogoUrl: null,
            customAccounts: [
                {
                    id: 'acc-custom',
                    type: 'BANK',
                    subtype: 'CHECKING_ACCOUNT',
                    name: 'Conta',
                    marketingName: null,
                    number: '1234',
                    currencyCode: 'BRL'
                }
            ],
            customTransactions: { 'acc-custom': [customTx] }
        });

        expect(await driver.getItem(SESSION, 'item-custom')).toMatchObject({
            id: 'item-custom',
            clientUserId: 'conn-custom',
            status: 'CREATING',
            executionStatus: 'CREATED',
            connectorName: 'Banco Custom',
            institutionLogoUrl: null
        });
        expect(await driver.listAccounts(SESSION, 'item-custom')).toHaveLength(1);
        expect((await allTransactions(driver, 'acc-custom')).map((entry) => entry.id)).toEqual(['tx-custom-1']);

        driver.reset();
        expect(await driver.getItem(SESSION, 'item-custom')).toBeNull();
    });

    it('lista as contas de cada item', async () => {
        const driver: MockMalvoClientDriver = driverOf();

        const nubank: readonly MalvoAccount[] = await driver.listAccounts(SESSION, MOCK_ITEM_NUBANK);
        const itau: readonly MalvoAccount[] = await driver.listAccounts(SESSION, MOCK_ITEM_ITAU);

        expect(nubank.map((account: MalvoAccount) => account.id).sort()).toEqual(['nubank-card', 'nubank-checking']);
        expect(nubank.find((account: MalvoAccount) => account.id === 'nubank-card')).toMatchObject({
            type: 'CREDIT',
            subtype: 'CREDIT_CARD'
        });
        expect(itau.map((account: MalvoAccount) => account.id)).toEqual(['itau-checking']);
        expect(await driver.listAccounts(SESSION, MOCK_ITEM_NOT_FOUND)).toEqual([]);
    });

    it('pagina as transações de 50 em 50 com cursor, cobrindo o conjunto canônico', async () => {
        const driver: MockMalvoClientDriver = driverOf();
        const first: MalvoTransactionPage = await driver.listTransactions(SESSION, {
            accountId: 'nubank-card',
            from: ALL_FROM,
            to: ALL_TO,
            cursor: null
        });

        const all: MalvoTransaction[] = await allTransactions(driver, 'nubank-card');

        expect(first.items).toHaveLength(MOCK_PAGE_SIZE);
        expect(first.next).toBe(String(MOCK_PAGE_SIZE));
        expect(all.length).toBeGreaterThan(MOCK_PAGE_SIZE);
        expect(new Set(all.map((transaction: MalvoTransaction) => transaction.id)).size).toBe(all.length);
    });

    it('entrega o valor do cartão com o sinal da Malvo, invertido em relação ao conjunto canônico', async () => {
        const driver: MockMalvoClientDriver = driverOf();
        const card: MalvoTransaction[] = await allTransactions(driver, 'nubank-card');
        const checking: MalvoTransaction[] = await allTransactions(driver, 'itau-checking');

        expect(card.find((transaction: MalvoTransaction) => transaction.description === 'NETFLIX.COM')?.amount).toBe(55.9);
        expect(checking.find((transaction: MalvoTransaction) => transaction.description === 'ALUGUEL IMOBILIARIA LOPES')?.amount).toBe(
            -6500
        );
    });

    it('leva o documento do favorecido dos Pix e a categoria do fornecedor', async () => {
        const checking: MalvoTransaction[] = await allTransactions(driverOf(), 'itau-checking');

        const pix: MalvoTransaction | undefined = checking.find((transaction: MalvoTransaction) =>
            transaction.description.startsWith('Pix enviado')
        );
        expect(pix).toMatchObject({
            paymentData: { payer: null, receiver: { name: 'Maria Souza', documentNumber: '00000000191' } },
            categoryId: '05000000',
            status: 'POSTED'
        });
        expect(checking.find((transaction: MalvoTransaction) => transaction.categoryId === '17000000')).toBeDefined();
    });

    it('lista conectores respeitando includeSandbox e suporta criar, reautorizar e excluir Item no mock', async () => {
        const driver: MockMalvoClientDriver = driverOf();
        const cpf: TaxpayerCpf = TaxpayerCpf.parse('529.982.247-25');

        const prod = await driver.listConnectors(SESSION, { includeSandbox: false });
        const all = await driver.listConnectors(SESSION, { includeSandbox: true });
        expect(prod.some((connector) => connector.id === MOCK_CONNECTOR_SANDBOX)).toBe(false);
        expect(all.some((connector) => connector.id === MOCK_CONNECTOR_SANDBOX)).toBe(true);

        driver.configureConnector(MOCK_CONNECTOR_NUBANK, {
            status: 'LOGIN_IN_PROGRESS',
            executionStatus: 'USER_AUTHORIZATION_PENDING',
            authorizationUrl: 'https://bank.mock/authorize?flow=1'
        });
        const created = await driver.createItem(SESSION, {
            connectorId: MOCK_CONNECTOR_NUBANK,
            cpf,
            clientUserId: 'conn-1',
            oauthRedirectUri: null,
            webhookUrl: null
        });
        expect(created.authorizationUrl).toBe('https://bank.mock/authorize?flow=1');
        expect(created.item).toMatchObject({ clientUserId: 'conn-1', status: 'LOGIN_IN_PROGRESS', connectorName: 'Nubank' });
        expect(await driver.getItem(SESSION, created.item.id)).toMatchObject({ id: created.item.id, clientUserId: 'conn-1' });

        const renewed = await driver.reauthorizeItem(SESSION, created.item.id, null);
        expect(renewed.item.id).toBe(created.item.id);

        await driver.deleteItem(SESSION, created.item.id);
        expect(await driver.getItem(SESSION, created.item.id)).toBeNull();
        expect(driver.deletedItemIds()).toContain(created.item.id.toLowerCase());
        await expect(driver.reauthorizeItem(SESSION, created.item.id, null)).rejects.toMatchObject({ name: 'MalvoNotFoundError' });
        await expect(
            driver.createItem(SESSION, { connectorId: 99999, cpf, clientUserId: 'conn-x', oauthRedirectUri: null, webhookUrl: null })
        ).rejects.toMatchObject({ name: 'MalvoNotFoundError' });
    });

    it('filtra pela janela de datas e trata cursor inválido como o começo', async () => {
        const driver: MockMalvoClientDriver = driverOf();
        const all: MalvoTransaction[] = await allTransactions(driver, 'nubank-checking');
        const last: string = all.at(-1)?.date ?? '';

        const since: MalvoTransactionPage = await driver.listTransactions(SESSION, {
            accountId: 'nubank-checking',
            from: last,
            to: last,
            cursor: 'lixo'
        });

        expect(since.items.length).toBeGreaterThan(0);
        expect(since.items.every((transaction: MalvoTransaction) => transaction.date === last)).toBe(true);
        expect(since.next).toBeNull();
    });
});
