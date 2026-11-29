import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FgcCoverageService } from '../../src/modules/fixed-income-coverage/services/fgc-coverage.service';
import { AuthTokens, SessionIssuerPort } from '../../src/modules/identity/ports/session-issuer.port';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';

interface SuggestionBody {
    readonly trigger: string;
    readonly classKey: string | null;
    readonly reason: string;
    readonly material: { readonly id: string; readonly triggers: readonly string[]; readonly title: string };
}

interface SuggestionsBody {
    readonly items: readonly SuggestionBody[];
}

interface CountRow {
    readonly total: string;
}

const PATH: string = '/study/suggestions';
const PRIORITY: readonly string[] = [
    'fgc_over_limit',
    'maturity_soon',
    'class_concentration',
    'issuer_concentration',
    'target_deviation',
    'spending_above_average',
    'cut_suggested',
    'goal_behind'
];
const PORTFOLIO_TRIGGERS: ReadonlySet<string> = new Set<string>(PRIORITY.slice(0, 5));
const SPENDING_TRIGGERS: ReadonlySet<string> = new Set<string>(['spending_above_average', 'cut_suggested']);
const REPEATED_CALLS: number = 10;

describe('GET /study/suggestions', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('study_suggestions');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function suggestionsOf(token: string): Promise<ApiResponse<SuggestionsBody>> {
        return harness.call<SuggestionsBody>(token, 'GET', PATH);
    }

    async function sampleAccount(label: string): Promise<Account> {
        const owner: Account = await harness.signUp(label);
        expect((await harness.call(owner.token, 'POST', '/onboarding/sample')).status).toBe(200);
        return owner;
    }

    async function aiUsageOf(companyId: string): Promise<number> {
        const result: { readonly rows: readonly CountRow[] } = await harness.pg.query<CountRow>(
            `SELECT count(*) AS total FROM "PaidUsageEntries" WHERE "companyId" = $1`,
            [companyId]
        );
        return Number(result.rows[0]?.total ?? 0);
    }

    function triggersOf(body: SuggestionsBody): string[] {
        return body.items.map((item: SuggestionBody): string => item.trigger);
    }

    it('conta sem nenhum estado recebe a lista vazia', async () => {
        const owner: Account = await harness.signUp('study_empty');

        const response: ApiResponse<SuggestionsBody> = await suggestionsOf(owner.token);

        expect(response.status).toBe(200);
        expect(response.body.items).toEqual([]);
    });

    it('sem sessão responde 401', async () => {
        const response: ApiResponse<{ readonly type: string }> = await harness.call(null, 'GET', PATH);

        expect(response.status).toBe(401);
        expect(response.body.type).toBe('identity.unauthorized');
    });

    it('a conta de exemplo recebe até 3 materiais diferentes, na ordem de prioridade, para Dono, Editor e Leitura', async () => {
        const owner: Account = await sampleAccount('study_sample');
        const editor: Account = await asRole(harness, owner, 'editor');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        const responses: ApiResponse<SuggestionsBody>[] = await Promise.all(
            [owner, editor, viewer].map(async (account: Account): Promise<ApiResponse<SuggestionsBody>> => suggestionsOf(account.token))
        );
        const body: SuggestionsBody = responses[0]?.body ?? { items: [] };
        const fired: ReadonlySet<string> = new Set<string>(triggersOf(body));

        expect(responses.map((response: ApiResponse<SuggestionsBody>): number => response.status)).toEqual([200, 200, 200]);
        expect(responses[1]?.body).toEqual(body);
        expect(responses[2]?.body).toEqual(body);
        expect(body.items.length).toBeGreaterThan(0);
        expect(body.items.length).toBeLessThanOrEqual(3);
        expect(new Set(body.items.map((item: SuggestionBody): string => item.material.id)).size).toBe(body.items.length);
        expect(triggersOf(body)).toEqual(PRIORITY.filter((trigger: string): boolean => fired.has(trigger)));
        expect(body.items.every((item: SuggestionBody): boolean => item.material.triggers.includes(item.trigger))).toBe(true);
        expect(body.items.every((item: SuggestionBody): boolean => item.reason.endsWith('.'))).toBe(true);
    });

    it('o título da conta de exemplo que vence em até 12 meses traz o nome e o mês no motivo', async () => {
        const owner: Account = await sampleAccount('study_maturity');

        const maturity: SuggestionBody | undefined = (await suggestionsOf(owner.token)).body.items.find(
            (item: SuggestionBody): boolean => item.trigger === 'maturity_soon'
        );

        expect(maturity?.reason).toMatch(/^.+ vence em [a-zç]+ de \d{4}\.$/u);
    });

    it('com Investimentos desligado, nenhum gatilho da carteira aparece', async () => {
        const owner: Account = await sampleAccount('study_no_portfolio');
        await harness.call(owner.token, 'PATCH', '/account/modules', { portfolio: false });

        const response: ApiResponse<SuggestionsBody> = await suggestionsOf(owner.token);

        expect(response.status).toBe(200);
        expect(triggersOf(response.body).filter((trigger: string): boolean => PORTFOLIO_TRIGGERS.has(trigger))).toEqual([]);
    });

    it('com Gastos desligado, nenhum gatilho de gastos aparece', async () => {
        const owner: Account = await sampleAccount('study_no_spending');
        await harness.call(owner.token, 'PATCH', '/account/modules', { spending: false });

        const response: ApiResponse<SuggestionsBody> = await suggestionsOf(owner.token);

        expect(response.status).toBe(200);
        expect(triggersOf(response.body).filter((trigger: string): boolean => SPENDING_TRIGGERS.has(trigger))).toEqual([]);
    });

    it('um leitor que falha é pulado e os outros respondem', async () => {
        const owner: Account = await sampleAccount('study_failing_reader');
        const before: readonly string[] = triggersOf((await suggestionsOf(owner.token)).body);
        vi.spyOn(harness.app.get(FgcCoverageService, { strict: false }), 'coverage').mockRejectedValue(new Error('quote missing'));

        const response: ApiResponse<SuggestionsBody> = await suggestionsOf(owner.token);

        expect(before).toContain('fgc_over_limit');
        expect(response.status).toBe(200);
        expect(triggersOf(response.body)).not.toContain('fgc_over_limit');
        expect(triggersOf(response.body)).toContain('maturity_soon');
    });

    it('10 chamadas não registram nenhum uso de IA na conta', async () => {
        const owner: Account = await sampleAccount('study_no_ai');
        const before: number = await aiUsageOf(owner.company.id);

        const statuses: number[] = [];
        for (let call: number = 0; call < REPEATED_CALLS; call += 1) {
            statuses.push((await suggestionsOf(owner.token)).status);
        }

        expect(statuses).toEqual(Array.from({ length: REPEATED_CALLS }, (): number => 200));
        expect(await aiUsageOf(owner.company.id)).toBe(before);
    });

    it('em en, o motivo e o material vêm em inglês', async () => {
        const owner: Account = await sampleAccount('study_en');
        await harness.pg.query(`UPDATE "Users" SET "locale" = 'en' WHERE "id" = $1`, [owner.user.id]);
        const issuer: SessionIssuerPort = harness.app.get(SessionIssuerPort, { strict: false });
        const tokens: AuthTokens = await harness.inCompany(owner.company.id, async () =>
            issuer.issueForNewLogin({ ...owner.user, locale: 'en' }, { ip: '203.0.113.7', userAgent: 'int-test' }, 'google', 'app')
        );

        const items: readonly SuggestionBody[] = (await suggestionsOf(tokens.accessToken)).body.items;
        const fgc: SuggestionBody | undefined = items.find((item: SuggestionBody): boolean => item.trigger === 'fgc_over_limit');

        expect(fgc?.reason).toMatch(/is above the FGC guarantee limit\.$/u);
        expect(fgc?.material.title).toBe('Bank securities');
    });
});
