import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { catalogConfig } from '../config/catalog.config';
import { CatalogSourceError } from '../domain/catalog.errors';
import { SOURCE_ERROR_CODES } from '../domain/catalog.types';
import { treasuryTypeOf } from '../domain/treasury-types';
import { cell, columnIndexes, linesOf } from '../drivers/line-stream';
import { fetchSource, sourceErrorOfStatus } from '../drivers/source-fetch';

export interface TesouroBond {
    readonly typeName: string;
    readonly maturityDate: string;
    readonly baseDate: string;
    readonly baseUnitPrice: string | null;
    readonly buyUnitPrice: string | null;
    readonly sellUnitPrice: string | null;
}

export type TesouroReadResult =
    { readonly changed: false } | { readonly changed: true; readonly baseDate: string; readonly bonds: readonly TesouroBond[] };

export interface TesouroReadOptions {
    readonly ignoreCache?: boolean;
}

export interface TesouroClose {
    readonly baseDate: string;
    readonly price: string;
}

export type TesouroMonthCloses = ReadonlyMap<string, ReadonlyMap<string, TesouroClose>>;

interface CachedCloses {
    readonly readAt: number;
    readonly closes: TesouroMonthCloses;
}

const HTTP_NOT_MODIFIED: number = 304;
const CLOSES_TTL_MS: number = 6 * 60 * 60 * 1000;
const MONTH_LENGTH: number = 7;
const REQUIRED_COLUMNS: readonly string[] = ['Tipo Titulo', 'Data Vencimento', 'Data Base', 'PU Base Manha'];
const DATE_PATTERN: RegExp = /^(\d{2})\/(\d{2})\/(\d{4})$/;

export function isoDateOf(brazilian: string): string | null {
    const match: RegExpExecArray | null = DATE_PATTERN.exec(brazilian);
    return match ? `${match[3] ?? ''}-${match[2] ?? ''}-${match[1] ?? ''}` : null;
}

export function decimalOf(brazilian: string): string | null {
    const normalized: string = brazilian.replaceAll('.', '').replace(',', '.');
    return /^\d+(\.\d+)?$/.test(normalized) ? normalized : null;
}

export function treasuryKeyOf(bond: TesouroBond): string | null {
    const type: { slug: string } | null = treasuryTypeOf(bond.typeName);
    return type === null ? null : `${type.slug}:${bond.maturityDate}`;
}

class LatestBondCollector {
    private latest: string = '';
    private bonds: TesouroBond[] = [];

    public offer(bond: TesouroBond | null): void {
        if (bond === null || bond.baseDate < this.latest) {
            return;
        }
        if (bond.baseDate > this.latest) {
            this.latest = bond.baseDate;
            this.bonds = [];
        }
        this.bonds.push(bond);
    }

    public result(): TesouroReadResult {
        if (this.latest === '') {
            throw new CatalogSourceError(SOURCE_ERROR_CODES.formatInvalid);
        }
        return { changed: true, baseDate: this.latest, bonds: this.bonds };
    }
}

class MonthCloseCollector {
    private readonly closes: Map<string, Map<string, TesouroClose>> = new Map<string, Map<string, TesouroClose>>();

    public offer(bond: TesouroBond | null): void {
        const key: string | null = bond === null ? null : treasuryKeyOf(bond);
        const price: string | null = bond === null ? null : (bond.baseUnitPrice ?? bond.sellUnitPrice);
        if (bond === null || key === null || price === null) {
            return;
        }
        const months: Map<string, TesouroClose> = this.closes.get(key) ?? new Map<string, TesouroClose>();
        const month: string = bond.baseDate.slice(0, MONTH_LENGTH);
        const previous: TesouroClose | undefined = months.get(month);
        if (previous === undefined || bond.baseDate > previous.baseDate) {
            months.set(month, { baseDate: bond.baseDate, price });
        }
        this.closes.set(key, months);
    }

    public result(): TesouroMonthCloses {
        if (this.closes.size === 0) {
            throw new CatalogSourceError(SOURCE_ERROR_CODES.formatInvalid);
        }
        return this.closes;
    }
}

@Injectable()
export class TesouroCsvReaderService {
    private etag: string | null = null;
    private lastModified: string | null = null;
    private cachedCloses: CachedCloses | null = null;

    public constructor(@Inject(catalogConfig.KEY) private readonly config: ConfigType<typeof catalogConfig>) {}

    public async readLatest(options: TesouroReadOptions = {}): Promise<TesouroReadResult> {
        const url: string | undefined = this.config.TESOURO_PRICES_CSV_URL;
        if (url === undefined) {
            throw new CatalogSourceError(SOURCE_ERROR_CODES.rejected);
        }
        const response: Response = await fetchSource(url, this.conditionalHeaders(options), this.config.CATALOG_HTTP_TIMEOUT_MS);
        if (response.status === HTTP_NOT_MODIFIED) {
            return { changed: false };
        }
        if (!response.ok) {
            throw sourceErrorOfStatus(response.status);
        }
        const result: TesouroReadResult = await this.parse(response);
        this.etag = response.headers.get('etag');
        this.lastModified = response.headers.get('last-modified');
        return result;
    }

    public async readMonthCloses(now: Date = new Date()): Promise<TesouroMonthCloses> {
        if (this.cachedCloses !== null && now.getTime() - this.cachedCloses.readAt < CLOSES_TTL_MS) {
            return this.cachedCloses.closes;
        }
        const url: string | undefined = this.config.TESOURO_PRICES_CSV_URL;
        if (url === undefined) {
            throw new CatalogSourceError(SOURCE_ERROR_CODES.rejected);
        }
        const response: Response = await fetchSource(url, {}, this.config.CATALOG_HTTP_TIMEOUT_MS);
        if (!response.ok) {
            throw sourceErrorOfStatus(response.status);
        }
        const collector: MonthCloseCollector = new MonthCloseCollector();
        await this.readRows(response, (bond: TesouroBond | null): void => {
            collector.offer(bond);
        });
        this.cachedCloses = { readAt: now.getTime(), closes: collector.result() };
        return this.cachedCloses.closes;
    }

    private conditionalHeaders(options: TesouroReadOptions): Record<string, string> {
        if (options.ignoreCache === true) {
            return {};
        }
        return {
            ...(this.etag === null ? {} : { 'If-None-Match': this.etag }),
            ...(this.lastModified === null ? {} : { 'If-Modified-Since': this.lastModified })
        };
    }

    private async parse(response: Response): Promise<TesouroReadResult> {
        const collector: LatestBondCollector = new LatestBondCollector();
        await this.readRows(response, (bond: TesouroBond | null): void => {
            collector.offer(bond);
        });
        return collector.result();
    }

    private async readRows(response: Response, sink: (bond: TesouroBond | null) => void): Promise<void> {
        let indexes: ReadonlyMap<string, number> | null = null;
        for await (const line of linesOf(response, 'utf-8')) {
            if (line.trim() === '') {
                continue;
            }
            if (indexes === null) {
                indexes = columnIndexes(line, REQUIRED_COLUMNS);
                continue;
            }
            sink(this.bondOf(line.split(';'), indexes));
        }
    }

    private bondOf(columns: readonly string[], indexes: ReadonlyMap<string, number>): TesouroBond | null {
        const maturityDate: string | null = isoDateOf(cell(columns, indexes, 'Data Vencimento'));
        const baseDate: string | null = isoDateOf(cell(columns, indexes, 'Data Base'));
        const typeName: string = cell(columns, indexes, 'Tipo Titulo');
        if (maturityDate === null || baseDate === null || typeName === '') {
            return null;
        }
        return {
            typeName,
            maturityDate,
            baseDate,
            baseUnitPrice: decimalOf(cell(columns, indexes, 'PU Base Manha')),
            buyUnitPrice: decimalOf(cell(columns, indexes, 'PU Compra Manha')),
            sellUnitPrice: decimalOf(cell(columns, indexes, 'PU Venda Manha'))
        };
    }
}
