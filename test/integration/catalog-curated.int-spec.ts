import { readFileSync } from 'node:fs';
import { AddressInfo, Server } from 'node:net';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import { AppModule } from '../../src/app.module';
import { CatalogSyncApplication } from '../../src/modules/catalog/application/catalog-sync.application';
import { parseCatalogConfig } from '../../src/modules/catalog/config/catalog.config';
import { CatalogSource, SyncRunOutcome } from '../../src/modules/catalog/domain/catalog.types';
import { ASSET_SOURCES, AssetSourcePort, SourceAsset } from '../../src/modules/catalog/ports/asset-source.port';
import { selectAssetSources } from '../../src/modules/catalog/services/asset-source-registry.service';
import { Account, AllocationHarness } from './support/allocation-harness';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';
import { isolateRedisForWorker } from './support/queue';

interface ItemBody {
    readonly symbol: string;
    readonly market: string;
    readonly typeGroup: string;
}

interface LineBody {
    readonly status: string;
    readonly reason: string | null;
    readonly ticker: string | null;
}

interface PreviewBody {
    readonly operations: LineBody[];
}

class UnusedLiveSource extends AssetSourcePort {
    public constructor(public readonly source: CatalogSource) {
        super();
    }

    public async fetchAll(): Promise<readonly SourceAsset[]> {
        return Promise.reject(new Error(`live ${this.source} must not run`));
    }
}

const SAMPLES: string = join(__dirname, '..', 'fixtures', 'investment-import', 'generated', 'crypto');

function curatedSources(): AssetSourcePort[] {
    const config = parseCatalogConfig({ IS_LOCAL: 'false', FINNHUB_API_KEY: 'unset', COINGECKO_API_KEY: 'UNSET' });
    return selectAssetSources(config, {
        b3: new UnusedLiveSource('b3'),
        us: new UnusedLiveSource('us'),
        crypto: new UnusedLiveSource('crypto'),
        tesouro: new UnusedLiveSource('tesouro'),
        cvm_funds: new UnusedLiveSource('cvm_funds')
    });
}

describe('catalog from the curated lists, with the provider keys unset', () => {
    let harness: AllocationHarness;
    let origin: string;
    let owner: Account;
    let sync: CatalogSyncApplication;

    beforeAll(async () => {
        const isolated: IsolatedDatabase = await createIsolatedDatabase('catalog_curated');
        process.env['DATABASE_URL'] = isolated.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(ASSET_SOURCES)
            .useValue(curatedSources())
            .compile();
        const app: INestApplication = testing.createNestApplication();
        await app.init();
        await app.listen(0);
        const address: AddressInfo = (app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        const pg: Client = new Client({ connectionString: isolated.url });
        await pg.connect();
        harness = new AllocationHarness(app, pg, origin, isolated);
        sync = app.get(CatalogSyncApplication, { strict: false });
        owner = await harness.signUp('catalogo-curado');
        await harness.pg.query(
            `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals","seenAt")
             VALUES ($1,'US','ZZZQ','ZZZQ','Fora da lista','stock','acoes_eua','acoes_eua','USD','us_equities',6,'2026-01-01')`,
            [crypto.randomUUID()]
        );
        await harness.pg.query(
            `INSERT INTO "ExchangeRates" ("id","currency","date","brlPerUnit","source") VALUES ($1,'USD','2025-06-10',5.6,'ptax')`,
            [crypto.randomUUID()]
        );
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function search(query: string): Promise<ItemBody[]> {
        const response: Response = await fetch(`${origin}/catalog/assets?${query}`, {
            headers: { authorization: `Bearer ${owner.token}` }
        });
        expect(response.status).toBe(200);
        return ((await response.json()) as { data: ItemBody[] }).data;
    }

    it('writes the US and crypto lists, twice in a row, without delisting an asset that came from another source', async () => {
        const us: SyncRunOutcome | null = await sync.runSource('us');
        const cryptoRun: SyncRunOutcome | null = await sync.runSource('crypto');
        const again: SyncRunOutcome | null = await sync.runSource('us');

        expect(us).toMatchObject({ status: 'succeeded', delisted: 0 });
        expect(cryptoRun).toMatchObject({ status: 'succeeded', delisted: 0 });
        expect(again).toMatchObject({ status: 'succeeded', upserted: 0, delisted: 0 });
        const runs = await harness.pg.query<{ source: string; status: string }>(
            `SELECT source, status FROM "CatalogSyncRuns" WHERE source IN ('us','crypto') ORDER BY "startedAt"`
        );
        expect(runs.rows).toEqual([
            { source: 'us', status: 'succeeded' },
            { source: 'crypto', status: 'succeeded' },
            { source: 'us', status: 'succeeded' }
        ]);
        const kept = await harness.pg.query<{ status: string }>(
            `SELECT status FROM "Assets" WHERE market = 'US' AND "externalId" = 'ZZZQ'`
        );
        expect(kept.rows).toEqual([{ status: 'active' }]);
    });

    it('finds AAPL, VOO, O among the REITs and bitcoin in the search', async () => {
        expect((await search('q=AAPL'))[0]).toMatchObject({ symbol: 'AAPL', market: 'US', typeGroup: 'acoes_eua' });
        expect((await search('q=VOO'))[0]).toMatchObject({ symbol: 'VOO', market: 'US' });
        expect((await search('q=O&group=reits'))[0]).toMatchObject({ symbol: 'O', typeGroup: 'reits' });
        expect((await search('q=bitcoin'))[0]).toMatchObject({ symbol: 'BTC', market: 'CRYPTO', typeGroup: 'cripto' });
    });

    it('resolves BTC and ETH of a Binance CSV through the curated crypto list', async () => {
        const name: string = 'binance-trades.csv';
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(readFileSync(join(SAMPLES, name)))]), name);
        const response: Response = await fetch(`${origin}/investment-imports/preview`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${owner.token}` }
        });
        const body: PreviewBody = (await response.json()) as PreviewBody;

        expect(response.status, JSON.stringify(body)).toBe(200);
        for (const ticker of ['BTC', 'ETH']) {
            const lines: LineBody[] = body.operations.filter((line: LineBody) => line.ticker === ticker);
            expect(lines.length).toBeGreaterThan(0);
            expect(lines.filter((line: LineBody) => line.reason === 'asset_not_found')).toEqual([]);
        }
    });
});
