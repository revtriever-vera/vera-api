import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssetDomain } from '../../src/modules/catalog/domain/asset.domain';
import { OWN_ASSET_REFERENCING_TABLES } from '../../src/modules/catalog/repositories/assets.repository';
import { applyEdits } from '../../src/modules/investment-import/domain/line-edits';
import { EvaluatedLine, StoredLine } from '../../src/modules/investment-import/domain/investment-import.types';
import { Evaluation, ImportLineEvaluatorService } from '../../src/modules/investment-import/services/import-line-evaluator.service';
import { QuotesSweepApplication } from '../../src/modules/market-data/application/quotes-sweep.application';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { POSITION_SEEDS, PositionSeed } from '../support/portfolio-fixtures';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';
import { seedAsset, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

interface ItemBody {
    readonly id: string;
    readonly symbol: string;
    readonly name: string;
    readonly market: string;
    readonly kind: string;
    readonly typeGroup: string;
    readonly currency: string;
    readonly suggestedClassKey: string | null;
    readonly dollarExposure: boolean;
    readonly quantityDecimals: number;
    readonly ownedByCompany: boolean;
}

interface ProblemBody {
    readonly type: string;
    readonly meta?: { readonly assetId?: string };
}

interface HoldingBody {
    readonly assetId: string | null;
    readonly missingQuote: boolean;
    readonly valueMinor: number;
    readonly valueSource: string;
}

interface AssetRow {
    readonly companyId: string | null;
    readonly externalId: string;
    readonly symbol: string;
    readonly quotesProvider: string;
    readonly status: string;
    readonly name: string;
}

interface ForeignKeyRow {
    readonly table: string;
}

const TODAY: string = DateUtil.todayInBrazil();

function seedOf(symbol: string): PositionSeed {
    return POSITION_SEEDS.find((seed: PositionSeed) => seed.symbol === symbol) as PositionSeed;
}

function usLine(ticker: string): StoredLine {
    return {
        lineId: 'L1',
        lineNumber: 1,
        kind: 'buy',
        incomeKind: null,
        direction: 'credit',
        tradeDate: '2026-08-05',
        ticker,
        quantity: '5',
        unitPrice: '12',
        grossMinor: 6000,
        feesMinor: 0,
        currency: 'USD',
        market: 'US',
        sourceRef: 'model:x:1',
        check: null
    };
}

describe('own assets registered by a company', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let aapl: string;
    let btc: string;

    beforeAll(async () => {
        process.env['MARKET_DATA_DRIVER'] = 'mock';
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('own_assets', publisher);
        aapl = await seedAsset(harness, seedOf('AAPL'), true);
        btc = await seedAsset(harness, seedOf('BTC'), true);
        await seedUsdRate(harness);
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function register(account: Account, body: unknown): Promise<ApiResponse<ItemBody & ProblemBody>> {
        return harness.call<ItemBody & ProblemBody>(account.token, 'POST', '/catalog/assets', body);
    }

    async function search(account: Account, text: string): Promise<ItemBody[]> {
        const response = await harness.call<{ data: ItemBody[] }>(account.token, 'GET', `/catalog/assets?q=${encodeURIComponent(text)}`);
        expect(response.status).toBe(200);
        return response.body.data;
    }

    async function assetRow(id: string): Promise<AssetRow | undefined> {
        const result = await harness.pg.query<AssetRow>(
            'SELECT "companyId","externalId","symbol","quotesProvider","status","name" FROM "Assets" WHERE "id" = $1',
            [id]
        );
        return result.rows[0];
    }

    async function count(table: string, assetId: string): Promise<number> {
        const result = await harness.pg.query<{ total: string }>(`SELECT count(*) AS total FROM "${table}" WHERE "assetId" = $1`, [
            assetId
        ]);
        return Number(result.rows[0]?.total ?? 0);
    }

    it('creates the asset for the company only, with the ticker upper-cased, the company externalId and the market provider', async () => {
        const owner: Account = await harness.signUp('own-create');

        const created = await register(owner, { market: 'US', symbol: 'zzzt', name: 'Teste Corp', kind: 'stock' });

        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            symbol: 'ZZZT',
            name: 'Teste Corp',
            market: 'US',
            kind: 'stock',
            typeGroup: 'acoes_eua',
            currency: 'USD',
            suggestedClassKey: 'acoes_eua',
            dollarExposure: true,
            quantityDecimals: 6,
            ownedByCompany: true
        });
        expect(await assetRow(created.body.id)).toMatchObject({
            companyId: owner.company.id,
            externalId: `${owner.company.id}:ZZZT`,
            symbol: 'ZZZT',
            quotesProvider: 'us_equities',
            status: 'active'
        });
        const fetched = await harness.call<ItemBody>(owner.token, 'GET', `/catalog/assets/${created.body.id}`);
        expect(fetched.status).toBe(200);
        expect(fetched.body).toEqual(created.body);
    });

    it('never shows the asset of one company to another: search, get, position and import', async () => {
        const a: Account = await harness.signUp('own-iso-a');
        const b: Account = await harness.signUp('own-iso-b');
        const created = await register(a, { market: 'US', symbol: 'ZISO', name: 'Isolada Inc', kind: 'stock' });
        expect(created.status).toBe(201);

        expect((await search(a, 'ZISO')).map((item: ItemBody) => item.id)).toEqual([created.body.id]);
        expect(await search(b, 'ZISO')).toEqual([]);
        expect(await search(b, 'Isolada')).toEqual([]);
        expect((await harness.call<ProblemBody>(b.token, 'GET', `/catalog/assets/${created.body.id}`)).status).toBe(404);
        const position = await harness.call<ProblemBody>(b.token, 'POST', '/positions', { assetId: created.body.id, quantity: '1' });
        expect(position.status).toBe(404);
        expect(position.body.type).toBe('catalog.asset_not_found');
        const price = await harness.call<ProblemBody>(b.token, 'PUT', `/manual-prices/${created.body.id}`, {
            price: '12',
            currency: 'USD',
            priceDate: TODAY
        });
        expect(price.status).toBe(404);

        const evaluator: ImportLineEvaluatorService = harness.app.get(ImportLineEvaluatorService, { strict: false });
        const inA: Evaluation = await harness.inCompany(a.company.id, async () =>
            evaluator.evaluate(null, applyEdits([usLine('ZISO')], []))
        );
        const inB: Evaluation = await harness.inCompany(b.company.id, async () =>
            evaluator.evaluate(null, applyEdits([usLine('ZISO')], []))
        );
        expect(inA.lines[0]).toMatchObject({ assetId: created.body.id });
        expect((inB.lines[0] as EvaluatedLine).assetId).toBeNull();
        expect(inB.lines[0]).toMatchObject({ status: 'blocked', reason: 'asset_not_found' });
    });

    it('lets two companies register the same ticker, each with its own asset', async () => {
        const a: Account = await harness.signUp('own-twin-a');
        const b: Account = await harness.signUp('own-twin-b');

        const inA = await register(a, { market: 'CRYPTO', symbol: 'ZCOIN', name: 'Moeda A', kind: 'crypto' });
        const inB = await register(b, { market: 'CRYPTO', symbol: 'ZCOIN', name: 'Moeda B', kind: 'crypto' });

        expect(inA.status).toBe(201);
        expect(inB.status).toBe(201);
        expect(inA.body.id).not.toBe(inB.body.id);
        expect((await search(a, 'ZCOIN')).map((item: ItemBody) => item.name)).toEqual(['Moeda A']);
        expect((await search(b, 'ZCOIN')).map((item: ItemBody) => item.name)).toEqual(['Moeda B']);
    });

    it('returns the asset the company already registered instead of duplicating it', async () => {
        const owner: Account = await harness.signUp('own-twice');
        const first = await register(owner, { market: 'US', symbol: 'ZDUP', name: 'Primeiro', kind: 'etf' });

        const second = await register(owner, { market: 'US', symbol: 'zdup', name: 'Segundo', kind: 'stock' });

        expect(first.status).toBe(201);
        expect(first.body.suggestedClassKey).toBeNull();
        expect(second.status).toBe(200);
        expect(second.body).toEqual(first.body);
        const rows = await harness.pg.query('SELECT 1 FROM "Assets" WHERE "companyId" = $1', [owner.company.id]);
        expect(rows.rowCount).toBe(1);
    });

    it('answers 409 with the catalog id when the shared catalog already has the market and ticker', async () => {
        const owner: Account = await harness.signUp('own-conflict');

        const stock = await register(owner, { market: 'US', symbol: 'aapl', name: 'Minha Apple', kind: 'stock' });
        const coin = await register(owner, { market: 'CRYPTO', symbol: 'BTC', name: 'Meu bitcoin', kind: 'crypto' });

        expect(stock.status).toBe(409);
        expect(stock.body).toMatchObject({ type: 'catalog.asset_already_in_catalog', meta: { assetId: aapl } });
        expect(coin.status).toBe(409);
        expect(coin.body.meta?.assetId).toBe(btc);
        const rows = await harness.pg.query('SELECT 1 FROM "Assets" WHERE "companyId" = $1', [owner.company.id]);
        expect(rows.rowCount).toBe(0);
    });

    it('refuses an invalid payload with 400 and a reader with 403', async () => {
        const owner: Account = await harness.signUp('own-invalid');
        const reader: Account = await asRole(harness, owner, 'viewer');

        for (const body of [
            { market: 'B3', symbol: 'ZZZT', name: 'X', kind: 'stock' },
            { market: 'US', symbol: 'ABCDEFGHIJKLM', name: 'X', kind: 'stock' },
            { market: 'US', symbol: 'ZZ$T', name: 'X', kind: 'stock' },
            { market: 'US', symbol: 'ZZZT', name: 'X', kind: 'crypto' }
        ]) {
            expect((await register(owner, body)).status, JSON.stringify(body)).toBe(400);
        }
        expect((await register(reader, { market: 'US', symbol: 'ZREAD', name: 'X', kind: 'stock' })).status).toBe(403);
    });

    it('takes a position with missingQuote until the company enters a price', async () => {
        const owner: Account = await harness.signUp('own-position');
        const created = await register(owner, { market: 'US', symbol: 'ZPOS', name: 'Posicao Inc', kind: 'stock' });

        const position = await harness.call(owner.token, 'POST', '/positions', { assetId: created.body.id, quantity: '3' });

        expect(position.status).toBe(201);
        const before = await harness.call<{ data: HoldingBody[] }>(owner.token, 'GET', '/portfolio/holdings');
        expect(before.body.data.find((item: HoldingBody) => item.assetId === created.body.id)).toMatchObject({
            missingQuote: true,
            valueMinor: 0
        });
        const price = await harness.call(owner.token, 'PUT', `/manual-prices/${created.body.id}`, {
            price: '12',
            currency: 'USD',
            priceDate: TODAY
        });
        expect(price.status).toBe(200);
        const after = await harness.call<{ data: HoldingBody[] }>(owner.token, 'GET', '/portfolio/holdings');
        expect(after.body.data.find((item: HoldingBody) => item.assetId === created.body.id)).toMatchObject({
            missingQuote: false,
            valueSource: 'manual',
            valueMinor: 19_512
        });
    });

    it('keeps the asset of a company out of the catalog sync: no delisting, no overwrite', async () => {
        const owner: Account = await harness.signUp('own-sync');
        const created = await register(owner, { market: 'US', symbol: 'ZSYNC', name: 'Nome da pessoa', kind: 'stock' });
        const domain: AssetDomain = harness.app.get(AssetDomain, { strict: false });
        const future: Date = new Date(Date.now() + 60_000);

        await domain.applySnapshot(
            'US',
            [
                {
                    market: 'US',
                    externalId: `${owner.company.id}:ZSYNC`,
                    symbol: 'ZSYNC',
                    name: 'Nome do fornecedor',
                    kind: 'stock',
                    typeGroup: 'acoes_eua',
                    suggestedClassKey: 'acoes_eua',
                    dollarExposure: true,
                    currency: 'USD',
                    quotesProvider: 'us_equities',
                    quantityDecimals: 6,
                    maturityDate: null,
                    popularRank: null,
                    rank: null,
                    sourceHash: 'h'
                }
            ],
            future,
            true
        );

        expect(await assetRow(created.body.id)).toMatchObject({ status: 'active', name: 'Nome da pessoa', companyId: owner.company.id });
        expect(await assetRow(aapl)).toMatchObject({ status: 'delisted' });
        await harness.pg.query(`UPDATE "Assets" SET "status" = 'active' WHERE "id" = $1`, [aapl]);
    });

    it('sends a held asset of a company to the quote sweep of its market', async () => {
        const owner: Account = await harness.signUp('own-sweep');
        const created = await register(owner, { market: 'CRYPTO', symbol: 'ZSWEEP', name: 'Varredura', kind: 'crypto' });
        await harness.call(owner.token, 'POST', '/positions', { assetId: created.body.id, quantity: '2' });
        publisher.published.length = 0;

        await harness.app.get(QuotesSweepApplication, { strict: false }).handleTick();

        const chunks = publisher.ofType('market-data.quotes.chunk.requested');
        const withOwn = chunks.find((message) => (message.payload as { assetIds: string[] }).assetIds.includes(created.body.id));
        expect(withOwn?.payload).toMatchObject({ provider: 'coingecko' });
    });

    it('exports the assets of the company and only them', async () => {
        const a: Account = await harness.signUp('own-export-a');
        const b: Account = await harness.signUp('own-export-b');
        await register(a, { market: 'US', symbol: 'ZEXP', name: 'Exportada', kind: 'reit' });

        const exportedA = await harness.call<{ sections: Record<string, unknown> }>(a.token, 'GET', '/account/export');
        const exportedB = await harness.call<{ sections: Record<string, unknown> }>(b.token, 'GET', '/account/export');

        expect(exportedA.body.sections['own-assets']).toEqual([
            expect.objectContaining({ market: 'US', symbol: 'ZEXP', name: 'Exportada', kind: 'reit' })
        ]);
        expect(exportedB.body.sections['own-assets']).toEqual([]);
    });

    it('lists as references to erase every table that points to Assets without a cascade and without the company cascade', async () => {
        const rows = await harness.pg.query<ForeignKeyRow>(
            `SELECT c.conrelid::regclass::text AS "table"
               FROM pg_constraint c
              WHERE c.contype = 'f'
                AND c.confrelid = '"Assets"'::regclass
                AND c.confdeltype <> 'c'
                AND NOT EXISTS (
                    SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'companyId' AND NOT a.attisdropped
                )`
        );

        const tables: string[] = rows.rows.map((row: ForeignKeyRow) => row.table.replaceAll('"', '')).sort();
        expect(tables).toEqual([...OWN_ASSET_REFERENCING_TABLES].sort());
    });

    it('deletes the account with its assets and everything pointing to them, without touching the catalog or another company', async () => {
        const a: Account = await harness.signUp('own-delete-a');
        const b: Account = await harness.signUp('own-delete-b');
        const own = await register(a, { market: 'US', symbol: 'ZDEL', name: 'Apagada', kind: 'stock' });
        const other = await register(b, { market: 'US', symbol: 'ZDEL', name: 'Fica', kind: 'stock' });
        const assetId: string = own.body.id;
        await harness.call(a.token, 'POST', '/positions', { assetId, quantity: '3' });
        await harness.call(a.token, 'POST', '/positions', { assetId: aapl, quantity: '1' });
        await harness.call(b.token, 'POST', '/positions', { assetId: other.body.id, quantity: '1' });
        await harness.call(a.token, 'PUT', `/manual-prices/${assetId}`, { price: '12', currency: 'USD', priceDate: TODAY });
        await harness.pg.query(
            `INSERT INTO "AssetQuotes" ("assetId","currency","price","priceDate","source") VALUES ($1,'USD','12',$2,'mock'), ($3,'USD','200',$2,'mock')`,
            [assetId, TODAY, aapl]
        );
        await harness.pg.query(
            `INSERT INTO "QuoteFetchFailures" ("id","assetId","provider","stage","reason") VALUES ($1,$2,'us_equities','fetch','not_found')`,
            [crypto.randomUUID(), assetId]
        );
        await harness.pg.query(
            `INSERT INTO "PortfolioEvents" ("id","assetId","kind","currency","source","externalKey") VALUES ($1,$2,'dividend','USD','test',$3)`,
            [crypto.randomUUID(), assetId, `own-delete-${assetId}`]
        );
        await harness.pg.query(
            `INSERT INTO "AssetIssuerLinks" ("id","assetId","issuerKind","cnpj","source") VALUES ($1,$2,'company','00000000000191','test')`,
            [crypto.randomUUID(), assetId]
        );
        const importId: string = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "InvestmentImports" ("id","companyId","fileName","fileSha256","source") VALUES ($1,$2,'nota.csv','sha','crypto_csv')`,
            [importId, a.company.id]
        );
        await harness.pg.query(
            `INSERT INTO "InvestmentOperations" ("id","companyId","importId","assetId","kind","tradeDate","quantity","unitPrice","grossMinor","currency","fingerprint")
             VALUES ($1,$2,$3,$4,'buy',$5,'3','12',3600,'USD','fp-own-delete')`,
            [crypto.randomUUID(), a.company.id, importId, assetId, TODAY]
        );

        const removed = await harness.call(a.token, 'DELETE', '/account', { confirmEmail: a.user.email });

        expect(removed.status).toBe(204);
        expect(await assetRow(assetId)).toBeUndefined();
        for (const table of [...OWN_ASSET_REFERENCING_TABLES, 'Positions', 'ManualPrices', 'InvestmentOperations']) {
            expect(await count(table, assetId), table).toBe(0);
        }
        expect(await assetRow(aapl)).toMatchObject({ companyId: null, status: 'active' });
        expect(await count('AssetQuotes', aapl)).toBe(1);
        expect(await assetRow(other.body.id)).toMatchObject({ companyId: b.company.id });
        expect(await count('Positions', other.body.id)).toBe(1);
        expect((await search(b, 'ZDEL')).map((item: ItemBody) => item.name)).toEqual(['Fica']);
    });
});
