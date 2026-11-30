import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigType } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogConfig } from '../config/catalog.config';
import { decimalOf, isoDateOf, TesouroBond, TesouroCsvReaderService, TesouroReadResult } from './tesouro-csv-reader.service';

type Config = ConfigType<typeof catalogConfig>;

const SAMPLE: string = readFileSync(join(__dirname, '..', 'drivers', 'fixtures', 'tesouro-prices-sample.csv'), 'utf-8');
const URL_FIXED: string = 'https://tesouro.example/prices.csv';

function service(url: string | null = URL_FIXED): TesouroCsvReaderService {
    return new TesouroCsvReaderService({ TESOURO_PRICES_CSV_URL: url ?? undefined, CATALOG_HTTP_TIMEOUT_MS: 1000 } as Config);
}

function csv(body: string, headers: Record<string, string> = {}): Response {
    return new Response(body, { status: 200, headers });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('TesouroCsvReaderService', () => {
    it('returns only the rows of the most recent Data Base', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(csv(SAMPLE)));

        const result: TesouroReadResult = await service().readLatest();

        expect(result.changed).toBe(true);
        if (!result.changed) {
            return;
        }
        expect(result.baseDate).toBe('2026-11-19');
        expect(result.bonds).toHaveLength(9);
        expect(result.bonds.every((bond: TesouroBond) => bond.baseDate === '2026-11-19')).toBe(true);
    });

    it('parses dates and Brazilian decimals', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(csv(SAMPLE)));

        const result: TesouroReadResult = await service().readLatest();

        expect(result.changed && result.bonds[0]).toEqual({
            typeName: 'Tesouro Selic',
            maturityDate: '2027-03-01',
            baseDate: '2026-11-19',
            baseUnitPrice: '20332.84',
            buyUnitPrice: '20343.78',
            sellUnitPrice: '20332.84'
        });
    });

    it('sends If-None-Match and If-Modified-Since after the first read and reports no change on 304', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(csv(SAMPLE, { etag: '"abc"', 'last-modified': 'Thu, 08 Oct 2026 10:00:00 GMT' }))
            .mockResolvedValueOnce(new Response(null, { status: 304 }));
        vi.stubGlobal('fetch', fetchMock);
        const reader: TesouroCsvReaderService = service();

        await reader.readLatest();
        const second: TesouroReadResult = await reader.readLatest();

        expect(second).toEqual({ changed: false });
        const [, init] = fetchMock.mock.calls[1] as [string, { headers: Record<string, string> }];
        expect(init.headers).toEqual({ 'If-None-Match': '"abc"', 'If-Modified-Since': 'Thu, 08 Oct 2026 10:00:00 GMT' });
    });

    it('ignores the stored validators when asked to', async () => {
        const fetchMock = vi.fn().mockImplementation(async () => Promise.resolve(csv(SAMPLE, { etag: '"abc"' })));
        vi.stubGlobal('fetch', fetchMock);
        const reader: TesouroCsvReaderService = service();

        await reader.readLatest();
        await reader.readLatest({ ignoreCache: true });

        const [, init] = fetchMock.mock.calls[1] as [string, { headers: Record<string, string> }];
        expect(init.headers).toEqual({});
    });

    it('fails with a format error when the header lacks required columns', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(csv('Titulo;Vencimento\nA;B\n')));

        await expect(service().readLatest()).rejects.toMatchObject({ errorCode: 'catalog.source_format_invalid' });
    });

    it('fails with a format error when no row can be read', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(csv('Tipo Titulo;Data Vencimento;Data Base;PU Base Manha\n\nA;nao-data;nao-data;1\n'))
        );

        await expect(service().readLatest()).rejects.toMatchObject({ errorCode: 'catalog.source_format_invalid' });
    });

    it('turns HTTP failures into neutral source errors', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('x', { status: 503 })));

        await expect(service().readLatest()).rejects.toMatchObject({ errorCode: 'catalog.source_unavailable' });
    });

    it('refuses to run without the configured URL', async () => {
        await expect(service(null).readLatest()).rejects.toMatchObject({ errorCode: 'catalog.source_rejected' });
    });

    it('converts dates and decimals', () => {
        expect(isoDateOf('15/05/2035')).toBe('2035-05-15');
        expect(isoDateOf('2035-05-15')).toBeNull();
        expect(decimalOf('1.234,56')).toBe('1234.56');
        expect(decimalOf('')).toBeNull();
        expect(decimalOf('abc')).toBeNull();
    });

    describe('readMonthCloses', () => {
        const HISTORY: string = [
            'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
            'Tesouro Selic;01/03/2029;30/01/2025;0,10;0,11;14810,00;14800,10;14800,10',
            'Tesouro Selic;01/03/2029;27/02/2025;0,10;0,11;14960,00;14950,50;14950,50',
            'Tesouro Selic;01/03/2029;03/02/2025;0,10;0,11;14820,00;14815,00;14815,00',
            'Tesouro Selic;01/03/2029;31/01/2025;0,10;0,11;14830,00;14825,40;14825,40',
            'Tesouro Prefixado;01/01/2029;31/01/2025;14,0;14,1;700,00;690,00;'
        ].join('\n');

        it('guarda o último PU de cada mês de cada título, com o PU de venda quando falta o base', async () => {
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue(csv(HISTORY)));

            const closes = await service().readMonthCloses(new Date('2026-11-28T12:00:00Z'));

            expect(closes.get('selic:2029-03-01')).toEqual(
                new Map([
                    ['2025-01', { baseDate: '2025-01-31', price: '14825.40' }],
                    ['2025-02', { baseDate: '2025-02-27', price: '14950.50' }]
                ])
            );
            expect(closes.get('prefixado:2029-01-01')?.get('2025-01')).toEqual({ baseDate: '2025-01-31', price: '690.00' });
        });

        it('baixa o arquivo uma vez e reaproveita entre contas até o prazo do cache', async () => {
            const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(async () => Promise.resolve(csv(HISTORY)));
            vi.stubGlobal('fetch', fetchMock);
            const reader: TesouroCsvReaderService = service();

            await reader.readMonthCloses(new Date('2026-11-28T12:00:00Z'));
            await reader.readMonthCloses(new Date('2026-11-28T15:00:00Z'));
            await reader.readMonthCloses(new Date('2026-11-29T12:00:00Z'));

            expect(fetchMock).toHaveBeenCalledTimes(2);
        });
    });

    describe('readWeekCloses', () => {
        const WEEKS: string = [
            'Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha',
            'Tesouro Selic;01/03/2029;03/11/2026;0,10;0,11;17010,00;17000,10;17000,10',
            'Tesouro Selic;01/03/2029;06/11/2026;0,10;0,11;17030,00;17020,50;17020,50',
            'Tesouro Selic;01/03/2029;05/11/2026;0,10;0,11;17020,00;17010,00;17010,00',
            'Tesouro Selic;01/03/2029;19/11/2026;0,10;0,11;17080,00;17070,40;17070,40',
            'Tesouro Selic;01/03/2029;18/11/2026;0,10;0,11;17070,00;17060,40;17060,40'
        ].join('\n');

        it('guarda o último PU de cada semana, na sexta da semana, e lê o arquivo uma vez para mês e semana', async () => {
            const fetchMock: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(async () => Promise.resolve(csv(WEEKS)));
            vi.stubGlobal('fetch', fetchMock);
            const reader: TesouroCsvReaderService = service();

            const weeks = await reader.readWeekCloses(new Date('2026-11-28T12:00:00Z'));
            await reader.readMonthCloses(new Date('2026-11-28T13:00:00Z'));

            expect(weeks.get('selic:2029-03-01')).toEqual(
                new Map([
                    ['2026-11-06', { baseDate: '2026-11-06', price: '17020.50' }],
                    ['2026-11-20', { baseDate: '2026-11-19', price: '17070.40' }]
                ])
            );
            expect(fetchMock).toHaveBeenCalledTimes(1);
        });
    });
});
