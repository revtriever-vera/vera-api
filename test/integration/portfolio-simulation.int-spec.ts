import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PortfolioSimulationPricesApplication } from '../../src/modules/portfolio-watch/application/portfolio-simulation-prices.application';
import { EvolutionResponse, evolutionResponseSchema } from '../../src/modules/portfolio-watch/validation/portfolio-evolution.schemas';
import { DateUtil } from '../../src/shared/utils/date.util';
import { Account, AllocationHarness } from './support/allocation-harness';
import { seedQuote } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

process.env['FIXED_INCOME_INDEX_DRIVER'] = 'mock';
process.env['MARKET_DATA_DRIVER'] = 'mock';

const TODAY: string = DateUtil.todayInBrazil();
const SIMULATION_PRICES: string = 'portfolio-simulation.prices.requested';

describe('evolução simulada da carteira de hoje', () => {
    let harness: AllocationHarness;
    let publisher: CapturingPublisher;
    let fundId: string;

    beforeAll(async () => {
        publisher = new CapturingPublisher();
        harness = await AllocationHarness.start('portfolio_simulation', publisher);
        fundId = crypto.randomUUID();
        await harness.pg.query(
            `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
             VALUES ($1,'CVM','22222222000191','FUNDO SIM','Fundo Simulado','fund','fundos','rf_pos','BRL','cvm',6)`,
            [fundId]
        );
        await seedQuote(harness, fundId, '2.5', 'BRL', 'cvm', TODAY);
    });

    afterAll(async () => {
        await harness.stop();
    });

    beforeEach(() => {
        publisher.published.length = 0;
    });

    async function evolution(account: Account): Promise<EvolutionResponse> {
        const response = await harness.call<EvolutionResponse>(account.token, 'GET', '/portfolio/evolution');
        expect(response.status).toBe(200);
        return evolutionResponseSchema.parse(response.body);
    }

    it('conta nova com um fundo: a leitura pede a busca uma vez; depois da busca, 12 semanas e cobertura total', async () => {
        const account: Account = await harness.signUp('simulation-fund');
        const created = await harness.call<{ id: string }>(account.token, 'POST', '/positions', { assetId: fundId, quantity: '4000' });
        expect(created.status).toBe(201);
        publisher.published.length = 0;

        const first: EvolutionResponse = await evolution(account);

        expect(first.simulation).toMatchObject({ status: 'building' });
        const requested = publisher.ofType(SIMULATION_PRICES);
        expect(requested).toHaveLength(1);
        expect(requested[0]?.options?.jobId).toBe(`portfolio-simulation-prices-${account.company.id}-read-${TODAY}`);
        expect(requested[0]?.options?.replaceExisting).toBeUndefined();

        const prices: PortfolioSimulationPricesApplication = harness.app.get(PortfolioSimulationPricesApplication, { strict: false });
        await harness.inCompany(account.company.id, async () => prices.ensurePrices(account.company.id));
        publisher.published.length = 0;
        const second: EvolutionResponse = await evolution(account);

        expect(second.simulation).toMatchObject({ status: 'ready', coverageBps: 10000, toDate: TODAY, excluded: [] });
        const weeks = second.simulation?.points.filter((point) => point.kind === 'week') ?? [];
        expect(weeks).toHaveLength(12);
        expect(new Set(weeks.map((point) => point.totalMinor)).size).toBeGreaterThan(1);
        expect(second.simulation?.points.at(-1)).toMatchObject({ kind: 'today', totalMinor: 1_000_000 });
        expect(publisher.ofType(SIMULATION_PRICES)).toHaveLength(0);
        expect(second.period).toEqual(first.period);
    });
});
