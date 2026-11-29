import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DateUtil } from '../../src/shared/utils/date.util';
import { monthsFromTo, shiftMonth } from '../../src/shared/utils/month.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedQuote } from './support/portfolio-seed';

const ENABLED: boolean = process.env['EVOLUTION_PERF'] === '1';
const TODAY: string = DateUtil.todayInBrazil();
const MONTHS: number = 84;
const ASSETS: number = 40;
const BUDGET_MS: number = 500;

describe.runIf(ENABLED)('desempenho da série da evolução (EVOLUTION_PERF=1)', () => {
    let harness: AllocationHarness;
    let account: Account;

    beforeAll(async () => {
        harness = await AllocationHarness.start('portfolio_evolution_perf');
        account = await harness.signUp('evolution-perf');
        const months: string[] = monthsFromTo(shiftMonth(TODAY.slice(0, 7), -(MONTHS - 1)), TODAY.slice(0, 7));
        for (let index: number = 0; index < ASSETS; index += 1) {
            const assetId: string = crypto.randomUUID();
            const symbol: string = `PERF${String(index).padStart(2, '0')}`;
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
                 VALUES ($1,'B3',$2,$2,$2,'stock','acoes_br','acoes_br','BRL','brapi',0)`,
                [assetId, symbol]
            );
            await seedQuote(harness, assetId, '40', 'BRL', 'brapi', TODAY);
            const created = await harness.call(account.token, 'POST', '/positions', { assetId, quantity: '100', averagePrice: '35' });
            expect(created.status).toBe(201);
            await harness.pg.query(
                `INSERT INTO "PortfolioMonthlySnapshots" ("id","companyId","month","assetId","holdingKind","classId","quantity","price","priceDate","valueMinor","currency","source","priceQuality")
                 SELECT gen_random_uuid(), $1, month, $2, 'position', NULL, '100', '40', NULL, 400000, 'BRL', 'rebuilt', 'estimated'
                   FROM unnest($3::text[]) AS month`,
                [account.company.id, assetId, months]
            );
        }
        await harness.pg.query(
            `INSERT INTO "PortfolioHistoryRebuilds" ("id","companyId","status","requestedAt","finishedAt") VALUES ($1,$2,'ready',now(),now())
             ON CONFLICT ("companyId") DO UPDATE SET "status" = 'ready', "finishedAt" = now()`,
            [crypto.randomUUID(), account.company.id]
        );
    });

    afterAll(async () => {
        await harness.stop();
    });

    it('84 meses e 40 ativos respondem em menos de 500 ms', async () => {
        await harness.call(account.token, 'GET', '/portfolio/evolution');
        const durations: number[] = [];
        for (let run: number = 0; run < 5; run += 1) {
            const startedAt: number = performance.now();
            const response = await harness.call<{ points: unknown[] }>(account.token, 'GET', '/portfolio/evolution');
            durations.push(performance.now() - startedAt);
            expect(response.body.points).toHaveLength(MONTHS + 1);
        }
        const median: number = [...durations].sort((left: number, right: number) => left - right)[2] ?? Number.POSITIVE_INFINITY;
        process.stdout.write(`evolution median ${median.toFixed(0)} ms\n`);
        expect(median).toBeLessThan(BUDGET_MS);
    });
});
