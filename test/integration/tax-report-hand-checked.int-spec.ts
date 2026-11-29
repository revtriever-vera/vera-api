import { AddressInfo, Server } from 'node:net';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TaxReportClockPort } from '../../src/modules/tax-report/ports/tax-report-clock.port';
import { Account, AllocationHarness, ApiResponse } from './support/allocation-harness';

interface DatedBody {
    readonly date: string;
    readonly quantity: string;
    readonly costMinor: number | null;
}

interface AssetBody {
    readonly symbol: string;
    readonly kind: string;
    readonly previous: DatedBody | null;
    readonly current: DatedBody | null;
    readonly today: { readonly quantity: string; readonly costMinor: number | null } | null;
    readonly status: string;
    readonly reason: string | null;
    readonly operationsCount: number;
    readonly firstTradeDate: string | null;
    readonly lastTradeDate: string | null;
    readonly group: string | null;
    readonly code: string | null;
    readonly issuerCnpj: string | null;
    readonly description: string | null;
}

interface PayerBody {
    readonly symbol: string;
    readonly issuerCnpj: string | null;
    readonly amountMinor: number;
    readonly withholdingLikely: boolean;
}

interface IncomeGroupBody {
    readonly sheet: string;
    readonly code: string | null;
    readonly reason: string | null;
    readonly payers: PayerBody[];
}

interface SaleMonthBody {
    readonly month: string;
    readonly stocksSoldMinor: number;
    readonly otherSoldMinor: number;
    readonly review: boolean;
    readonly unknownAmount: boolean;
}

interface HolderBody {
    readonly holderUserId: string | null;
    readonly assets: AssetBody[];
    readonly income: { readonly source: string; readonly groups: IncomeGroupBody[] };
    readonly saleMonths: SaleMonthBody[];
}

interface ReportBody {
    readonly year: number;
    readonly partial: boolean;
    readonly holders: HolderBody[];
}

interface PreviewBody {
    readonly previewId: string;
    readonly operations: { readonly lineId: string; readonly status: string; readonly reason: string | null }[];
}

interface CommitBody {
    readonly applied: number;
}

type Cell = string | number;

const NOW: Date = new Date('2026-11-29T15:00:00Z');
const BROKER: string = 'CORRETORA FICTICIA S.A.';
const NEGOTIATION_HEADER: readonly string[] = [
    'Data do Negócio',
    'Tipo de Movimentação',
    'Mercado',
    'Prazo/Vencimento',
    'Instituição',
    'Código de Negociação',
    'Quantidade',
    'Preço',
    'Valor'
];
const MOVEMENT_HEADER: readonly string[] = [
    'Entrada/Saída',
    'Data',
    'Movimentação',
    'Produto',
    'Instituição',
    'Quantidade',
    'Preço unitário',
    'Valor da Operação'
];

const CATALOG: readonly (readonly [string, string, string, string])[] = [
    ['PETR4', 'Petrobras PN', 'stock', 'acoes_br'],
    ['ITSA4', 'Itausa PN', 'stock', 'acoes_br'],
    ['MXRF11', 'Maxi Renda FII', 'fii', 'fii'],
    ['BOVA11', 'iShares Ibovespa ETF', 'etf', 'acoes_br'],
    ['AAPL34', 'Apple BDR', 'bdr', 'acoes_eua']
];

const ISSUER_LINKS: readonly (readonly [string, string, string])[] = [
    ['PETR4', 'company', '33000167000101'],
    ['ITSA4', 'company', '61532644000115'],
    ['MXRF11', 'fund', '97521225000125']
];

function trade(date: string, side: string, ticker: string, quantity: number, price: number): Cell[] {
    const fractional: boolean = ticker.endsWith('F');
    const market: string = fractional ? 'Mercado Fracionário' : 'Mercado à Vista';
    return [date, side, market, '-', BROKER, ticker, quantity, price, Math.round(quantity * price * 100) / 100];
}

function credit(date: string, movement: string, product: string, quantity: number, value: number): Cell[] {
    return ['Credito', date, movement, product, BROKER, quantity, Math.round((value / quantity) * 1e6) / 1e6, value];
}

const NEGOTIATION: readonly Cell[][] = [
    trade('15/03/2024', 'Compra', 'PETR4', 100, 30),
    trade('10/06/2024', 'Compra', 'PETR4F', 7, 36.11),
    trade('20/08/2024', 'Compra', 'ITSA4', 1200, 9.5),
    trade('05/09/2024', 'Compra', 'MXRF11', 500, 10.2),
    trade('12/11/2024', 'Compra', 'BOVA11', 20, 125),
    trade('02/12/2024', 'Compra', 'ITSA4', 800, 9.85),
    trade('03/02/2025', 'Compra', 'PETR4', 150, 38),
    trade('14/03/2025', 'Venda', 'ITSA4', 2000, 10.8),
    trade('14/03/2025', 'Venda', 'PETR4', 100, 41),
    trade('07/04/2025', 'Compra', 'AAPL34', 30, 55),
    trade('22/05/2025', 'Compra', 'MXRF11', 300, 9.8),
    trade('18/07/2025', 'Venda', 'MXRF11', 200, 10.1),
    trade('11/08/2025', 'Compra', 'BOVA11', 10, 130),
    trade('15/09/2025', 'Compra', 'AAPL34', 20, 57.37),
    trade('09/10/2025', 'Venda', 'PETR4', 50, 39),
    trade('03/12/2025', 'Venda', 'AAPL34', 10, 60)
];

const PETROBRAS: string = 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS';
const ITAUSA: string = 'ITSA4 - ITAUSA S.A.';
const MAXI_RENDA: string = 'MXRF11 - MAXI RENDA FUNDO DE INVESTIMENTO IMOBILIARIO - FII';
const APPLE: string = 'AAPL34 - APPLE INC';

const MOVEMENT: readonly Cell[][] = [
    credit('15/10/2024', 'Rendimento', MAXI_RENDA, 500, 50),
    credit('20/12/2024', 'Dividendo', PETROBRAS, 107, 53.5),
    credit('02/01/2025', 'Dividendo', ITAUSA, 2000, 40),
    ['Debito', '18/03/2025', 'Transferência - Liquidação', PETROBRAS, BROKER, 100, 41, 4100],
    credit('20/05/2025', 'Dividendo', PETROBRAS, 157, 70.65),
    credit('13/06/2025', 'Rendimento', MAXI_RENDA, 800, 80),
    credit('14/07/2025', 'Rendimento', MAXI_RENDA, 800, 80),
    credit('14/08/2025', 'Rendimento', MAXI_RENDA, 600, 54),
    credit('21/08/2025', 'Dividendo', PETROBRAS, 157, 47.1),
    credit('21/08/2025', 'Juros Sobre Capital Próprio', PETROBRAS, 157, 39.25),
    credit('14/11/2025', 'Dividendo', APPLE, 50, 6)
];

async function workbookOf(sheet: string, header: readonly string[], rows: readonly Cell[][]): Promise<Buffer> {
    const workbook: ExcelJS.Workbook = new ExcelJS.Workbook();
    const worksheet: ExcelJS.Worksheet = workbook.addWorksheet(sheet);
    worksheet.addRow([...header]);
    for (const row of rows) {
        worksheet.addRow(row);
    }
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('GET /tax-report against a hand-checked B3 portfolio (#449)', () => {
    let harness: AllocationHarness;
    let origin: string;
    let account: Account;

    beforeAll(async () => {
        harness = await AllocationHarness.start('tax_report_hand_checked');
        const address: AddressInfo = (harness.app.getHttpServer() as Server).address() as AddressInfo;
        origin = `http://127.0.0.1:${String(address.port)}`;
        const ids: Record<string, string> = {};
        for (const [symbol, name, kind, group] of CATALOG) {
            const id: string = crypto.randomUUID();
            await harness.pg.query(
                `INSERT INTO "Assets" ("id","market","externalId","symbol","name","kind","typeGroup","suggestedClassKey","currency","quotesProvider","quantityDecimals")
                 VALUES ($1,'B3',$2,$2,$3,$4,$5,$5,'BRL','brapi',0)`,
                [id, symbol, name, kind, group]
            );
            ids[symbol] = id;
        }
        for (const [symbol, issuerKind, cnpj] of ISSUER_LINKS) {
            await harness.pg.query(
                `INSERT INTO "AssetIssuerLinks" ("id","assetId","issuerKind","cnpj","source") VALUES (gen_random_uuid(), $1, $2, $3, 'cvm_fca')`,
                [ids[symbol], issuerKind, cnpj]
            );
        }
        vi.spyOn(harness.app.get(TaxReportClockPort, { strict: false }), 'now').mockReturnValue(NOW);
        account = await harness.signUp('hand_checked');
        await importFile(await workbookOf('Negociação', NEGOTIATION_HEADER, NEGOTIATION), 'negociacao-2024-2025.xlsx');
        await importFile(await workbookOf('Movimentação', MOVEMENT_HEADER, MOVEMENT), 'movimentacao-2024-2025.xlsx');
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await harness.stop();
    });

    async function importFile(file: Buffer, name: string): Promise<void> {
        const form: FormData = new FormData();
        form.append('file', new Blob([new Uint8Array(file)]), name);
        const response: Response = await fetch(`${origin}/investment-imports/preview`, {
            method: 'POST',
            body: form,
            headers: { authorization: `Bearer ${account.token}` }
        });
        expect(response.status).toBe(200);
        const preview: PreviewBody = (await response.json()) as PreviewBody;
        expect(preview.operations.filter((line) => line.status === 'rejected')).toEqual([]);
        const commit: ApiResponse<CommitBody> = await harness.call<CommitBody>(account.token, 'POST', '/investment-imports', {
            previewId: preview.previewId,
            edits: []
        });
        expect(commit.status).toBe(201);
    }

    async function reportOf(year: number): Promise<HolderBody> {
        const response: ApiResponse<ReportBody> = await harness.call<ReportBody>(account.token, 'GET', `/tax-report?year=${String(year)}`);
        expect(response.status).toBe(200);
        expect(response.body.holders).toHaveLength(1);
        const holder: HolderBody | undefined = response.body.holders[0];
        expect(holder?.holderUserId).toBeNull();
        return holder as HolderBody;
    }

    function assetOf(holder: HolderBody, symbol: string): AssetBody | undefined {
        return holder.assets.find((asset: AssetBody): boolean => asset.symbol === symbol);
    }

    it('reports each asset of 2025 at both 31/12 by average cost, with group, code, CNPJ and description', async () => {
        const holder: HolderBody = await reportOf(2025);

        expect(holder.assets.map((asset: AssetBody): string => asset.symbol)).toEqual(['AAPL34', 'BOVA11', 'ITSA4', 'MXRF11', 'PETR4']);
        expect(assetOf(holder, 'PETR4')).toMatchObject({
            kind: 'stock',
            previous: { date: '2024-12-31', quantity: '107', costMinor: 325277 },
            current: { date: '2025-12-31', quantity: '107', costMinor: 372742 },
            today: { quantity: '107', costMinor: 372742 },
            status: 'verified',
            reason: null,
            operationsCount: 5,
            firstTradeDate: '2024-03-15',
            lastTradeDate: '2025-10-09',
            group: '03',
            code: '01',
            issuerCnpj: '33000167000101',
            description: '107 ações de Petrobras PN (PETR4), CNPJ 33.000.167/0001-01, custo médio de R$ 34,84 por unidade.'
        });
        expect(assetOf(holder, 'ITSA4')).toMatchObject({
            kind: 'stock',
            previous: { date: '2024-12-31', quantity: '2000', costMinor: 1928000 },
            current: { date: '2025-12-31', quantity: '0', costMinor: 0 },
            today: null,
            status: 'verified',
            group: '03',
            code: '01',
            issuerCnpj: '61532644000115',
            description: 'Posição encerrada em 2025.'
        });
        expect(assetOf(holder, 'MXRF11')).toMatchObject({
            kind: 'fii',
            previous: { date: '2024-12-31', quantity: '500', costMinor: 510000 },
            current: { date: '2025-12-31', quantity: '600', costMinor: 603000 },
            status: 'verified',
            group: '07',
            code: '03',
            issuerCnpj: '97521225000125',
            description: '600 cotas de Maxi Renda FII (MXRF11), CNPJ 97.521.225/0001-25, custo médio de R$ 10,05 por unidade.'
        });
        expect(assetOf(holder, 'BOVA11')).toMatchObject({
            kind: 'etf',
            previous: { date: '2024-12-31', quantity: '20', costMinor: 250000 },
            current: { date: '2025-12-31', quantity: '30', costMinor: 380000 },
            status: 'verified',
            group: '07',
            code: '06',
            issuerCnpj: '10406511000161',
            description: '30 cotas de iShares Ibovespa ETF (BOVA11), CNPJ 10.406.511/0001-61, custo médio de R$ 126,67 por unidade.'
        });
        expect(assetOf(holder, 'AAPL34')).toMatchObject({
            kind: 'bdr',
            previous: { date: '2024-12-31', quantity: '0', costMinor: 0 },
            current: { date: '2025-12-31', quantity: '40', costMinor: 223792 },
            status: 'verified',
            group: '04',
            code: '04',
            issuerCnpj: null,
            description: '40 BDRs de Apple BDR (AAPL34), custo médio de R$ 55,95 por unidade.'
        });
    });

    it('sums the income credited in 2025 by sheet and code, leaving out what was credited in 2024', async () => {
        const holder: HolderBody = await reportOf(2025);

        expect(holder.income.source).toBe('statement');
        expect(
            holder.income.groups.map((group: IncomeGroupBody) => ({
                sheet: group.sheet,
                code: group.code,
                reason: group.reason,
                payers: group.payers.map((payer: PayerBody) => [payer.symbol, payer.issuerCnpj, payer.amountMinor, payer.withholdingLikely])
            }))
        ).toEqual([
            {
                sheet: 'exempt',
                code: '09',
                reason: null,
                payers: [
                    ['ITSA4', '61532644000115', 4000, false],
                    ['PETR4', '33000167000101', 11775, false]
                ]
            },
            { sheet: 'exclusive', code: '10', reason: null, payers: [['PETR4', '33000167000101', 3925, false]] },
            { sheet: 'exempt', code: '99', reason: null, payers: [['MXRF11', '97521225000125', 21400, false]] },
            { sheet: 'review', code: null, reason: 'bdr_income', payers: [['AAPL34', null, 600, false]] }
        ]);
    });

    it('lists the months of 2025 with a sale and marks the ones to check on the ReVar', async () => {
        const holder: HolderBody = await reportOf(2025);

        expect(holder.saleMonths).toEqual([
            { month: '2025-03', stocksSoldMinor: 2570000, otherSoldMinor: 0, review: true, unknownAmount: false },
            { month: '2025-07', stocksSoldMinor: 0, otherSoldMinor: 202000, review: true, unknownAmount: false },
            { month: '2025-10', stocksSoldMinor: 195000, otherSoldMinor: 0, review: false, unknownAmount: false },
            { month: '2025-12', stocksSoldMinor: 0, otherSoldMinor: 60000, review: true, unknownAmount: false }
        ]);
    });

    it('closes 2024 where 2025 opens, with the income of 2024 and no sale', async () => {
        const holder: HolderBody = await reportOf(2024);

        expect(
            holder.assets
                .filter((asset: AssetBody): boolean => asset.operationsCount > 0)
                .map((asset: AssetBody) => [asset.symbol, asset.previous?.quantity, asset.current?.quantity, asset.current?.costMinor])
        ).toEqual([
            ['BOVA11', '0', '20', 250000],
            ['ITSA4', '0', '2000', 1928000],
            ['MXRF11', '0', '500', 510000],
            ['PETR4', '0', '107', 325277]
        ]);
        expect(
            holder.income.groups.map((group: IncomeGroupBody) => [
                group.code,
                group.payers.map((payer: PayerBody) => [payer.symbol, payer.amountMinor])
            ])
        ).toEqual([
            ['09', [['PETR4', 5350]]],
            ['99', [['MXRF11', 5000]]]
        ]);
        expect(holder.saleMonths).toEqual([]);
    });

    it.fails('leaves out of 2024 an asset first bought in 2025 (bug revtriever-vera/vera#526)', async () => {
        const holder: HolderBody = await reportOf(2024);

        expect(assetOf(holder, 'AAPL34')).toBeUndefined();
    });
});
