import { Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssetDomain } from '../../src/modules/catalog/domain/asset.domain';
import { AssetsRepository } from '../../src/modules/catalog/repositories/assets.repository';
import { IdUtil } from '../../src/shared/utils/id.util';
import { createTestDatabase, inRollback, TestDatabase } from './support/test-database';

const LOGO: string = 'https://icons.brapi.dev/icons/ITUB4.svg';

describe('catalog asset logos', () => {
    let database: TestDatabase;
    let domain: AssetDomain;

    beforeAll(async () => {
        database = await createTestDatabase();
        domain = new AssetDomain(new AssetsRepository(database.client, database.context));
    });

    afterAll(async () => {
        await database.destroy();
    });

    async function seedAsset(symbol: string, companyId: string | null = null): Promise<string> {
        const db: Kysely<unknown> = database.client.executor as unknown as Kysely<unknown>;
        const id: string = IdUtil.newId();
        if (companyId !== null) {
            await sql`INSERT INTO "Companies" (id, name) VALUES (${companyId}, 'Empresa')`.execute(db);
        }
        await sql`INSERT INTO "Assets" (id, "companyId", market, "externalId", symbol, name, kind, "typeGroup", currency, "quotesProvider", "quantityDecimals")
            VALUES (${id}, ${companyId}, 'B3', ${`${symbol}-${id}`}, ${symbol}, ${symbol}, 'stock', 'b3_stock', 'BRL', 'brapi', 0)`.execute(
            db
        );
        return id;
    }

    it('records a logo once, and the same logo again writes nothing', async () => {
        await inRollback(database.client, async () => {
            const id: string = await seedAsset('ITUB4');

            await expect(domain.recordLogos([{ assetId: id, logoUrl: LOGO }])).resolves.toBe(1);
            await expect(domain.recordLogos([{ assetId: id, logoUrl: LOGO }])).resolves.toBe(0);

            expect(await domain.logosOf([id])).toEqual(new Map([[id, LOGO]]));
        });
    });

    it('replaces a logo that changed and reads the batch by id, leaving out the assets without one', async () => {
        await inRollback(database.client, async () => {
            const first: string = await seedAsset('ITUB4');
            const second: string = await seedAsset('PETR4');
            const without: string = await seedAsset('WEGE3');
            await domain.recordLogos([{ assetId: first, logoUrl: LOGO }]);

            await expect(
                domain.recordLogos([
                    { assetId: first, logoUrl: 'https://icons.brapi.dev/icons/ITUB4-v2.svg' },
                    { assetId: second, logoUrl: 'https://icons.brapi.dev/icons/PETR4.svg' }
                ])
            ).resolves.toBe(2);

            expect(await domain.logosOf([first, second, without])).toEqual(
                new Map([
                    [first, 'https://icons.brapi.dev/icons/ITUB4-v2.svg'],
                    [second, 'https://icons.brapi.dev/icons/PETR4.svg']
                ])
            );
        });
    });

    it('does not write a logo on an asset a company created', async () => {
        await inRollback(database.client, async () => {
            const own: string = await seedAsset('MEU1', IdUtil.newId());

            await expect(domain.recordLogos([{ assetId: own, logoUrl: LOGO }])).resolves.toBe(0);
            expect(await domain.logosOf([own])).toEqual(new Map());
        });
    });
});
