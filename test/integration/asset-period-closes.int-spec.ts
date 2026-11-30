import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';
import { AppModule } from '../../src/app.module';
import { QueuePublisherPort } from '../../src/core/queue/queue.types';
import { CatalogSyncApplication } from '../../src/modules/catalog/application/catalog-sync.application';
import { QuoteGroup } from '../../src/modules/market-data/domain/market-data.types';
import {
    CloseResult,
    HISTORICAL_PRICE_SOURCES,
    HistoricalPriceSourcePort,
    HistoryRequest
} from '../../src/modules/market-data/ports/historical-price-source.port';
import { ProviderAsset } from '../../src/modules/market-data/ports/quote-provider.port';
import { AssetPeriodCloseService, PeriodCloseView } from '../../src/modules/market-data/services/asset-period-close.service';
import { MarketDataPruneService } from '../../src/modules/market-data/services/market-data-prune.service';
import { createIsolatedDatabase, IsolatedDatabase } from './support/isolated-database';
import { CapturingPublisher, isolateRedisForWorker } from './support/queue';

const WEEKS: string[] = ['2026-11-13', '2026-11-20'];
const NOW: Date = new Date('2026-11-29T15:00:00Z');

class CountingSource extends HistoricalPriceSourcePort {
    public calls: number = 0;

    public constructor(public readonly group: QuoteGroup) {
        super();
    }

    public available(): boolean {
        return true;
    }

    public results(request: HistoryRequest): Promise<CloseResult[]> {
        this.calls += 1;
        return Promise.resolve(
            request.assets.flatMap((item: ProviderAsset): CloseResult[] =>
                request.dates.map((date: string): CloseResult => ({
                    assetId: item.assetId,
                    date,
                    outcome: 'found',
                    close: {
                        assetId: item.assetId,
                        date,
                        price: '12.5',
                        adjustedPrice: null,
                        currency: 'BRL',
                        priceDate: date,
                        source: 'brapi'
                    }
                }))
            )
        );
    }
}

describe('fechamentos semanais guardados uma vez para todas as contas', () => {
    const brapi: CountingSource = new CountingSource('brapi');
    let app: INestApplication;
    let isolated: IsolatedDatabase;
    let pg: Client;
    let closes: AssetPeriodCloseService;
    let itub: string;

    beforeAll(async () => {
        isolated = await createIsolatedDatabase('asset_period_closes');
        process.env['DATABASE_URL'] = isolated.url;
        await isolateRedisForWorker(inject('redisNode'));
        process.env['NODE_ENV'] = 'test';
        process.env['IS_LOCAL'] = 'true';
        process.env['DEPLOY_ENV'] = 'local';
        process.env['CATALOG_DRIVER'] = 'mock';
        process.env['MARKET_DATA_DRIVER'] = 'mock';

        const testing: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
            .overrideProvider(QueuePublisherPort)
            .useValue(new CapturingPublisher())
            .overrideProvider(HISTORICAL_PRICE_SOURCES)
            .useValue([brapi])
            .compile();
        app = testing.createNestApplication();
        await app.init();
        pg = new Client({ connectionString: isolated.url });
        await pg.connect();
        await app.get(CatalogSyncApplication, { strict: false }).syncAllNow();
        itub = (await pg.query<{ id: string }>('SELECT id FROM "Assets" WHERE "externalId" = $1', ['ITUB4'])).rows[0]?.id ?? '';
        closes = app.get(AssetPeriodCloseService, { strict: false });
    });

    afterAll(async () => {
        await pg.end();
        await app.close();
        await isolated.drop();
    });

    beforeEach(async () => {
        brapi.calls = 0;
        await pg.query('DELETE FROM "AssetPeriodCloses"');
    });

    it('o segundo pedido, de outra conta ou da mesma, não chama a fonte de novo', async () => {
        await closes.ensure([itub], WEEKS, [], NOW);
        await closes.ensure([itub], WEEKS, [], NOW);
        const view: PeriodCloseView = await closes.view([itub], WEEKS, NOW);

        expect(brapi.calls).toBe(1);
        expect(view.missing).toEqual([]);
        expect(view.stored.map((row) => [row.periodEnd, row.price, row.priceDate, row.missed])).toEqual([
            ['2026-11-13', '12.5000000000', '2026-11-13', false],
            ['2026-11-20', '12.5000000000', '2026-11-20', false]
        ]);
    });

    it('dois pedidos ao mesmo tempo não falham e deixam uma linha por semana', async () => {
        await Promise.all([closes.ensure([itub], WEEKS, [], NOW), closes.ensure([itub], WEEKS, [], NOW)]);

        const rows = await pg.query<{ count: string }>('SELECT count(*) FROM "AssetPeriodCloses" WHERE "assetId" = $1', [itub]);
        expect(Number(rows.rows[0]?.count)).toBe(2);
    });

    it('a limpeza apaga as semanas de mais de 2 anos', async () => {
        await closes.ensure([itub], WEEKS, [], NOW);
        await pg.query(
            `INSERT INTO "AssetPeriodCloses" (id, "assetId", "periodKind", "periodEnd", price, currency, "priceDate", source)
             VALUES (gen_random_uuid(), $1, 'week', '2023-06-02', 10, 'BRL', '2023-06-02', 'brapi')`,
            [itub]
        );

        await app.get(MarketDataPruneService, { strict: false }).pruneAll(NOW);

        const rows = await pg.query<{ periodEnd: string }>(
            `SELECT to_char("periodEnd", 'YYYY-MM-DD') AS "periodEnd" FROM "AssetPeriodCloses" ORDER BY 1`
        );
        expect(rows.rows.map((row) => row.periodEnd)).toEqual(WEEKS);
    });
});
