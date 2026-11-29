import { Workbook, Worksheet } from 'exceljs';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../../src/modules/fixed-income/domain/curve/business-days';
import { DateUtil } from '../../src/shared/utils/date.util';
import { asRole } from '../support/as-role';
import { Account, AllocationHarness, ApiResponse, RawResponse } from './support/allocation-harness';
import { seedPrototypeAssets, seedUsdRate } from './support/portfolio-seed';
import { CapturingPublisher } from './support/queue';

const TODAY: string = DateUtil.todayInBrazil();
const USD_RATE: string = '5.42';

interface ItemBody {
    readonly id: string;
    readonly type?: string;
    readonly kind: string;
    readonly side: string;
    readonly name: string | null;
    readonly valueMinor: number;
    readonly nativeValueMinor: number;
    readonly valueDate: string;
    readonly stale: boolean;
    readonly endedOn: string | null;
    readonly holderUserId: string | null;
    readonly values: { valueDate: string; valueMinor: number; installmentsLeft: number | null }[];
    readonly meta?: Record<string, unknown>;
}

interface OverviewBody {
    readonly baseCurrency: string;
    readonly asOf: string;
    readonly netMinor: number;
    readonly assetsMinor: number;
    readonly debtsMinor: number;
    readonly investments: { included: boolean; valueMinor: number; missingQuotes: number };
    readonly missingRate: boolean;
    readonly items: Omit<ItemBody, 'values'>[];
}

interface ExportBody {
    readonly sections: {
        readonly 'net-worth'?: {
            items: { id: string; kind: string; side: string; name: string | null; endedOn: string | null }[];
            values: { itemId: string; valueDate: string; valueMinor: number; installmentsLeft: number | null; currency: string }[];
        };
    };
}

describe('net worth', () => {
    let harness: AllocationHarness;
    let assetIds: Record<string, string>;

    beforeAll(async () => {
        harness = await AllocationHarness.start('net_worth', new CapturingPublisher());
        assetIds = await seedPrototypeAssets(harness);
        await seedUsdRate(harness, USD_RATE);
    });

    afterAll(async () => {
        await harness.stop();
    });

    async function create(account: Account, body: Record<string, unknown>): Promise<ApiResponse<ItemBody>> {
        return harness.call<ItemBody>(account.token, 'POST', '/net-worth/items', body);
    }

    async function overview(account: Account, holder: string = 'any'): Promise<OverviewBody> {
        const response: ApiResponse<OverviewBody> = await harness.call<OverviewBody>(account.token, 'GET', `/net-worth?holder=${holder}`);
        expect(response.status).toBe(200);
        return response.body;
    }

    async function portfolioTotal(account: Account, holder: string = 'any'): Promise<number> {
        return (await harness.call<{ totalMinor: number }>(account.token, 'GET', `/portfolio/overview?holder=${holder}`)).body.totalMinor;
    }

    async function addPosition(account: Account, symbol: string, holderUserId: string | null = null): Promise<void> {
        const response = await harness.call(account.token, 'POST', '/positions', {
            assetId: assetIds[symbol],
            quantity: '100',
            holderUserId
        });
        expect(response.status).toBe(201);
    }

    it('exige sessão e respeita os papéis: leitura só lê, edição escreve, e isola por company', async () => {
        const owner: Account = await harness.signUp('roles');
        const viewer: Account = await asRole(harness, owner, 'viewer');
        const editor: Account = await asRole(harness, owner, 'editor');
        const other: Account = await harness.signUp('roles-other');
        const id: string = crypto.randomUUID();
        const anonymous: number[] = await Promise.all(
            [
                harness.call(null, 'GET', '/net-worth'),
                harness.call(null, 'POST', '/net-worth/items', {}),
                harness.call(null, 'GET', `/net-worth/items/${id}`),
                harness.call(null, 'POST', `/net-worth/items/${id}/values`, {}),
                harness.call(null, 'PATCH', `/net-worth/items/${id}`, {}),
                harness.call(null, 'DELETE', `/net-worth/items/${id}`)
            ].map(async (call) => (await call).status)
        );
        const created: ApiResponse<ItemBody> = await create(editor, { kind: 'fgts', valueMinor: 1_000_000 });
        const path: string = `/net-worth/items/${created.body.id}`;
        const viewerWrites: number[] = [
            (await create(viewer, { kind: 'fgts', valueMinor: 1 })).status,
            (await harness.call(viewer.token, 'POST', `${path}/values`, { valueMinor: 2 })).status,
            (await harness.call(viewer.token, 'PATCH', path, { name: 'x' })).status,
            (await harness.call(viewer.token, 'DELETE', path)).status
        ];
        const viewerReads: number[] = [
            (await harness.call(viewer.token, 'GET', '/net-worth')).status,
            (await harness.call(viewer.token, 'GET', path)).status
        ];
        const foreign: ApiResponse<ItemBody>[] = [
            await harness.call<ItemBody>(other.token, 'GET', path),
            await harness.call<ItemBody>(other.token, 'POST', `${path}/values`, { valueMinor: 5 }),
            await harness.call<ItemBody>(other.token, 'PATCH', path, { name: 'invadido' }),
            await harness.call<ItemBody>(other.token, 'DELETE', path)
        ];

        expect(anonymous).toEqual([401, 401, 401, 401, 401, 401]);
        expect(created.status).toBe(201);
        expect(viewerWrites).toEqual([403, 403, 403, 403]);
        expect(viewerReads).toEqual([200, 200]);
        expect(foreign.map((response) => [response.status, response.body.type])).toEqual(Array(4).fill([404, 'net_worth.item_not_found']));
        expect((await overview(other)).items).toEqual([]);
        expect((await harness.call<ItemBody>(owner.token, 'GET', path)).body.values).toEqual([
            { valueDate: TODAY, valueMinor: 1_000_000, installmentsLeft: null }
        ]);
    });

    it('cria com só o tipo e o valor e recusa valor zero, negativo ou data no futuro com 422', async () => {
        const owner: Account = await harness.signUp('create');

        const home: ApiResponse<ItemBody> = await create(owner, { kind: 'real_estate', valueMinor: 40_000_000 });
        const refused: ApiResponse<ItemBody>[] = [
            await create(owner, { kind: 'real_estate', valueMinor: 0 }),
            await create(owner, { kind: 'mortgage', valueMinor: -10 }),
            await create(owner, { kind: 'vehicle', valueMinor: 100, valueDate: addDays(TODAY, 1) })
        ];
        const malformed: number[] = [
            (await create(owner, { kind: 'boat', valueMinor: 10 })).status,
            (await create(owner, { kind: 'fgts', valueMinor: 1.5 })).status,
            (await create(owner, { kind: 'fgts' })).status,
            (await create(owner, { kind: 'fgts', valueMinor: 10, valueDate: '2026-02-30' })).status
        ];

        expect(home.status).toBe(201);
        expect(home.body).toMatchObject({
            kind: 'real_estate',
            side: 'asset',
            name: null,
            valueMinor: 40_000_000,
            valueDate: TODAY,
            stale: false,
            endedOn: null,
            holderUserId: null
        });
        expect(refused.map((response) => [response.status, response.body.type])).toEqual([
            [422, 'net_worth.value_not_positive'],
            [422, 'net_worth.value_not_positive'],
            [422, 'net_worth.date_in_future']
        ]);
        expect(malformed).toEqual([400, 400, 400, 400]);
        expect((await overview(owner)).items).toHaveLength(1);
    });

    it('guarda o histórico em ordem de data, substitui o valor do mesmo dia e marca valor velho como desatualizado', async () => {
        const owner: Account = await harness.signUp('values');
        const fgts: ApiResponse<ItemBody> = await create(owner, { kind: 'fgts', valueMinor: 1_000_000, valueDate: addDays(TODAY, -120) });
        const path: string = `/net-worth/items/${fgts.body.id}/values`;

        const older = await harness.call<ItemBody>(owner.token, 'POST', path, { valueMinor: 900_000, valueDate: addDays(TODAY, -200) });
        const same = await harness.call<ItemBody>(owner.token, 'POST', path, { valueMinor: 1_100_000, valueDate: addDays(TODAY, -120) });
        const staleNow: boolean = (await overview(owner)).items[0]?.stale ?? false;
        const fresh = await harness.call<ItemBody>(owner.token, 'POST', path, { valueMinor: 1_200_000 });
        const read = await harness.call<ItemBody>(owner.token, 'GET', `/net-worth/items/${fgts.body.id}`);

        expect([fgts.body.stale, older.status, same.status, fresh.status]).toEqual([true, 201, 201, 201]);
        expect(staleNow).toBe(true);
        expect(read.body.values).toEqual([
            { valueDate: addDays(TODAY, -200), valueMinor: 900_000, installmentsLeft: null },
            { valueDate: addDays(TODAY, -120), valueMinor: 1_100_000, installmentsLeft: null },
            { valueDate: TODAY, valueMinor: 1_200_000, installmentsLeft: null }
        ]);
        expect(read.body).toMatchObject({ valueMinor: 1_200_000, valueDate: TODAY, stale: false });
        expect((await harness.call<ItemBody>(owner.token, 'POST', path, { valueMinor: 0 })).body.type).toBe('net_worth.value_not_positive');
    });

    it('soma investimentos, bens e dívidas; o encerrado para de contar e fica na lista; excluir some com ele', async () => {
        const owner: Account = await harness.signUp('totals');
        await addPosition(owner, 'PETR4');
        const invested: number = await portfolioTotal(owner);
        await create(owner, { kind: 'real_estate', valueMinor: 40_000_000, name: 'Apartamento' });
        const loan: ApiResponse<ItemBody> = await create(owner, { kind: 'mortgage', valueMinor: 25_000_000 });
        const car: ApiResponse<ItemBody> = await create(owner, { kind: 'vehicle', valueMinor: 5_000_000, valueDate: addDays(TODAY, -10) });
        await create(owner, { kind: 'fgts', valueMinor: 3_000_000 });

        const before: OverviewBody = await overview(owner);
        const ended = await harness.call<ItemBody>(owner.token, 'PATCH', `/net-worth/items/${car.body.id}`, {
            endedOn: TODAY,
            name: 'Carro velho'
        });
        const futureEnd = await harness.call<ItemBody>(owner.token, 'PATCH', `/net-worth/items/${loan.body.id}`, {
            endedOn: addDays(TODAY, 1)
        });
        const afterEnd: OverviewBody = await overview(owner);
        const removed = await harness.call(owner.token, 'DELETE', `/net-worth/items/${loan.body.id}`);
        const afterRemove: OverviewBody = await overview(owner);

        expect(invested).toBeGreaterThan(0);
        expect(before).toMatchObject({
            baseCurrency: 'BRL',
            asOf: TODAY,
            investments: { included: true, valueMinor: invested, missingQuotes: 0 },
            assetsMinor: 48_000_000,
            debtsMinor: 25_000_000,
            netMinor: invested + 48_000_000 - 25_000_000,
            missingRate: false
        });
        expect(before.items.map((item) => item.kind)).toEqual(['fgts', 'real_estate', 'vehicle', 'mortgage']);
        expect(ended.body).toMatchObject({ endedOn: TODAY, name: 'Carro velho', stale: false });
        expect([futureEnd.status, futureEnd.body.type]).toEqual([422, 'net_worth.date_in_future']);
        expect(afterEnd.assetsMinor).toBe(43_000_000);
        expect(afterEnd.items.find((item) => item.id === car.body.id)?.endedOn).toBe(TODAY);
        expect(removed.status).toBe(204);
        expect(afterRemove).toMatchObject({ debtsMinor: 0, netMinor: invested + 43_000_000 });
        expect((await harness.call(owner.token, 'GET', `/net-worth/items/${loan.body.id}`)).status).toBe(404);
        expect((await harness.call(owner.token, 'DELETE', `/net-worth/items/${loan.body.id}`)).status).toBe(404);
    });

    it('respeita o filtro de titular igual à Visão geral e valida o titular', async () => {
        const owner: Account = await harness.signUp('holder');
        const ana: Account = await asRole(harness, owner, 'editor');
        await addPosition(owner, 'PETR4');
        await addPosition(owner, 'ITUB4', ana.user.id);
        await create(owner, { kind: 'fgts', valueMinor: 1_000_000, holderUserId: ana.user.id });
        const whole: ApiResponse<ItemBody> = await create(owner, { kind: 'vehicle', valueMinor: 2_000_000 });
        const outsider: ApiResponse<ItemBody> = await create(owner, { kind: 'fgts', valueMinor: 1, holderUserId: crypto.randomUUID() });

        const views: OverviewBody[] = [await overview(owner), await overview(owner, 'all'), await overview(owner, ana.user.id)];
        const totals: number[] = [
            await portfolioTotal(owner),
            await portfolioTotal(owner, 'all'),
            await portfolioTotal(owner, ana.user.id)
        ];
        const moved = await harness.call<ItemBody>(owner.token, 'PATCH', `/net-worth/items/${whole.body.id}`, {
            holderUserId: ana.user.id
        });

        expect(views.map((view) => view.investments.valueMinor)).toEqual(totals);
        expect(views.map((view) => view.assetsMinor)).toEqual([3_000_000, 2_000_000, 1_000_000]);
        expect(views.map((view) => view.netMinor)).toEqual(totals.map((total, index) => total + [3_000_000, 2_000_000, 1_000_000][index]!));
        expect([outsider.status, outsider.body.type]).toEqual([422, 'members.invalid_holder']);
        expect(moved.body.holderUserId).toBe(ana.user.id);
    });

    it('com o módulo Investimentos desligado os investimentos não entram', async () => {
        const owner: Account = await harness.signUp('modules');
        await addPosition(owner, 'PETR4');
        await create(owner, { kind: 'fgts', valueMinor: 1_000_000 });
        expect((await harness.call(owner.token, 'PATCH', '/account/modules', { portfolio: false, spending: true })).status).toBe(200);

        expect(await overview(owner)).toMatchObject({
            investments: { included: false, valueMinor: 0, missingQuotes: 0 },
            netMinor: 1_000_000
        });
    });

    it('com moeda base USD converte os itens pela cotação que a carteira usa', async () => {
        const owner: Account = await harness.signUp('usd');
        await addPosition(owner, 'PETR4');
        await create(owner, { kind: 'real_estate', valueMinor: 40_000_000 });
        await create(owner, { kind: 'mortgage', valueMinor: 25_000_000 });
        expect((await harness.call(owner.token, 'PUT', '/allocation/settings', { baseCurrency: 'USD' })).status).toBe(200);

        const view: OverviewBody = await overview(owner);
        const asset: number = Math.round(40_000_000 / Number(USD_RATE));
        const debt: number = Math.round(25_000_000 / Number(USD_RATE));

        expect(view).toMatchObject({ baseCurrency: 'USD', assetsMinor: asset, debtsMinor: debt, missingRate: false });
        expect(view.investments.valueMinor).toBe(await portfolioTotal(owner));
        expect(view.netMinor).toBe(view.investments.valueMinor + asset - debt);
        expect(view.items.map((item) => item.nativeValueMinor)).toEqual([40_000_000, 25_000_000]);
    });

    it('aceita 50 itens ativos, recusa o 51º com código próprio e encerrar abre espaço', async () => {
        const owner: Account = await harness.signUp('limit');
        const ids: string[] = [];
        for (let index: number = 0; index < 50; index += 1) {
            ids.push((await create(owner, { kind: 'other_asset', valueMinor: index + 1 })).body.id);
        }

        const first: string = ids[0] ?? '';
        const refused: ApiResponse<ItemBody> = await create(owner, { kind: 'other_debt', valueMinor: 1 });
        await harness.call(owner.token, 'PATCH', `/net-worth/items/${first}`, { endedOn: TODAY });
        const fits: ApiResponse<ItemBody> = await create(owner, { kind: 'other_debt', valueMinor: 1 });
        const reopen = await harness.call<ItemBody>(owner.token, 'PATCH', `/net-worth/items/${first}`, { endedOn: null });

        expect([refused.status, refused.body.type, refused.body.meta?.['limit']]).toEqual([422, 'net_worth.limit_reached', 50]);
        expect(fits.status).toBe(201);
        expect([reopen.status, reopen.body.type]).toEqual([422, 'net_worth.limit_reached']);
    });

    async function rowsOf(zip: JSZip, file: string, sheet: number): Promise<unknown[][]> {
        const workbook: Workbook = new Workbook();
        await workbook.xlsx.load(
            (await (zip.file(file) as JSZip.JSZipObject).async('nodebuffer')) as unknown as Parameters<Workbook['xlsx']['load']>[0]
        );
        const worksheet: Worksheet = workbook.worksheets[sheet] as Worksheet;
        const rows: unknown[][] = [];
        worksheet.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
        return rows;
    }

    it('Exportar tudo leva os itens e os valores da company, no JSON e na planilha', async () => {
        const owner: Account = await harness.signUp('export-a');
        const other: Account = await harness.signUp('export-b');
        const home: ApiResponse<ItemBody> = await create(owner, { kind: 'real_estate', valueMinor: 40_000_000, name: 'Apartamento' });
        await harness.call(owner.token, 'POST', `/net-worth/items/${home.body.id}/values`, {
            valueMinor: 41_000_000,
            valueDate: addDays(TODAY, -1)
        });
        await create(owner, { kind: 'mortgage', valueMinor: 25_000_000 });
        await create(other, { kind: 'fgts', valueMinor: 1, name: 'Da B' });

        const json = await harness.call<ExportBody>(owner.token, 'GET', '/account/export');
        const sheets: RawResponse = await harness.callRaw(owner.token, '/account/export/spreadsheets');

        const section = json.body.sections['net-worth'];
        expect(section?.items.map((item) => [item.kind, item.side, item.name])).toEqual([
            ['real_estate', 'asset', 'Apartamento'],
            ['mortgage', 'debt', null]
        ]);
        expect(section?.values.filter((value) => value.itemId === home.body.id)).toEqual([
            { itemId: home.body.id, valueDate: addDays(TODAY, -1), valueMinor: 41_000_000, installmentsLeft: null, currency: 'BRL' },
            { itemId: home.body.id, valueDate: TODAY, valueMinor: 40_000_000, installmentsLeft: null, currency: 'BRL' }
        ]);
        const zip: JSZip = await JSZip.loadAsync(sheets.bytes);
        const items: unknown[][] = await rowsOf(zip, 'patrimonio.xlsx', 0);
        const values: unknown[][] = await rowsOf(zip, 'patrimonio.xlsx', 1);
        expect(items.map((row) => [row[0], row[1], row[2], row[6]])).toEqual([
            ['Item', 'Tipo', 'Lado', 'Titular'],
            ['Apartamento', 'Imóvel', 'Bem', 'Conta toda'],
            ['Financiamento do imóvel', 'Financiamento do imóvel', 'Dívida', 'Conta toda']
        ]);
        expect(values).toHaveLength(4);
        expect(JSON.stringify(json.body)).not.toContain('Da B');
    });

    it('quando a pessoa sai da conta, os itens dela passam para a Conta toda', async () => {
        const owner: Account = await harness.signUp('departure');
        const ana: Account = await asRole(harness, owner, 'editor');
        const hers: ApiResponse<ItemBody> = await create(owner, { kind: 'vehicle', valueMinor: 5_000_000, holderUserId: ana.user.id });

        expect((await harness.call(owner.token, 'DELETE', `/members/${ana.user.id}`)).status).toBe(204);
        expect((await harness.call<ItemBody>(owner.token, 'GET', `/net-worth/items/${hers.body.id}`)).body.holderUserId).toBeNull();
    });
});
