import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthTokens, SessionIssuerPort } from '../../src/modules/identity/ports/session-issuer.port';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';

interface MaterialBody {
    readonly id: string;
    readonly source: string;
    readonly url: string;
    readonly format: string;
    readonly contentLocale: string;
    readonly theme: string;
    readonly triggers: readonly string[];
    readonly classKeys: readonly string[];
    readonly checkedAt: string;
    readonly title: string;
    readonly summary: string;
}

interface MaterialsBody {
    readonly items: readonly MaterialBody[];
}

const PATH: string = '/study/materials';
const SPENDING_THEMES: readonly string[] = ['orcamento', 'dividas'];
const SHARED_THEMES: readonly string[] = ['objetivos', 'reserva'];

describe('GET /study/materials', () => {
    let harness: AllocationHarness;

    beforeAll(async () => {
        harness = await AllocationHarness.start('study_materials');
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function materialsOf(token: string): Promise<ApiResponse<MaterialsBody>> {
        return harness.call<MaterialsBody>(token, 'GET', PATH);
    }

    function themesOf(body: MaterialsBody): ReadonlySet<string> {
        return new Set(body.items.map((item: MaterialBody): string => item.theme));
    }

    it('Dono, Editor e Leitura recebem os 38 materiais com os dois módulos ligados', async () => {
        const owner: Account = await harness.signUp('study_roles');
        const editor: Account = await asRole(harness, owner, 'editor');
        const viewer: Account = await asRole(harness, owner, 'viewer');

        for (const account of [owner, editor, viewer]) {
            const response: ApiResponse<MaterialsBody> = await materialsOf(account.token);
            expect(response.status).toBe(200);
            expect(response.body.items).toHaveLength(38);
        }
        const fgc: MaterialBody | undefined = (await materialsOf(owner.token)).body.items.find(
            (item: MaterialBody): boolean => item.id === 'b3-fgc'
        );
        expect(fgc).toMatchObject({
            source: 'b3',
            url: 'https://borainvestir.b3.com.br/glossario/fundo-garantidor-de-credito-fgc/',
            format: 'page',
            contentLocale: 'pt-BR',
            theme: 'fgc',
            triggers: ['fgc_over_limit'],
            classKeys: [],
            checkedAt: '2026-11-28',
            title: 'Fundo Garantidor de Créditos (FGC)'
        });
    });

    it('sem sessão responde 401', async () => {
        const response: ApiResponse<{ readonly type: string }> = await harness.call(null, 'GET', PATH);

        expect(response.status).toBe(401);
        expect(response.body.type).toBe('identity.unauthorized');
    });

    it('com Gastos desligado, não vem orçamento nem dívidas, e objetivos e reserva continuam', async () => {
        const owner: Account = await harness.signUp('study_no_spending');
        await harness.call(owner.token, 'PATCH', '/account/modules', { spending: false });

        const themes: ReadonlySet<string> = themesOf((await materialsOf(owner.token)).body);

        expect(SPENDING_THEMES.filter((theme: string): boolean => themes.has(theme))).toEqual([]);
        expect(SHARED_THEMES.every((theme: string): boolean => themes.has(theme))).toBe(true);
        expect(themes.has('fiis')).toBe(true);
    });

    it('com Investimentos desligado, só vêm os temas de Gastos e os dos dois módulos', async () => {
        const owner: Account = await harness.signUp('study_no_portfolio');
        await harness.call(owner.token, 'PATCH', '/account/modules', { portfolio: false });

        const themes: ReadonlySet<string> = themesOf((await materialsOf(owner.token)).body);

        expect(themes).toEqual(new Set([...SPENDING_THEMES, ...SHARED_THEMES]));
    });

    it('em en, título e resumo vêm em inglês e o idioma do conteúdo continua pt-BR', async () => {
        const owner: Account = await harness.signUp('study_en');
        await harness.pg.query(`UPDATE "Users" SET "locale" = 'en' WHERE "id" = $1`, [owner.user.id]);
        const issuer: SessionIssuerPort = harness.app.get(SessionIssuerPort, { strict: false });
        const tokens: AuthTokens = await harness.inCompany(owner.company.id, async () =>
            issuer.issueForNewLogin({ ...owner.user, locale: 'en' }, { ip: '203.0.113.7', userAgent: 'int-test' }, 'google', 'app')
        );

        const items: readonly MaterialBody[] = (await materialsOf(tokens.accessToken)).body.items;
        const fgc: MaterialBody | undefined = items.find((item: MaterialBody): boolean => item.id === 'b3-fgc');

        expect(items).toHaveLength(38);
        expect(fgc?.title).toBe('Credit Guarantee Fund (FGC)');
        expect(fgc?.summary).toBe('What the FGC covers, the limit per taxpayer and per banking group, and what is left out.');
        expect(items.every((item: MaterialBody): boolean => item.contentLocale === 'pt-BR')).toBe(true);
    });
});
