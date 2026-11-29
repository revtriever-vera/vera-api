import { Injectable } from '@nestjs/common';
import { HolderFilter, matchesHolder } from '../../../shared/holder/holder-filter';
import { Asset, AssetCatalogService } from '../../catalog/services/asset-catalog.service';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { InvestmentOperationsReaderService, LedgerOperation } from '../../positions/services/investment-operations-reader.service';
import { PositionHistoryService } from '../../positions/services/position-history.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { codesFromOf, codesTableFor } from '../domain/declaration-codes';
import { CatalogAsset, heldElsewhereOf, IssuerFacts, linkedAssetIds, payersOf, reportedAssetOf } from '../domain/reported-assets';
import { isWithin, windowOf, yearRangeOf } from '../domain/report-window';
import { TaxReportYearOutOfRangeError } from '../domain/tax-report.errors';
import { HeldPosition, holdersOf } from '../domain/tax-report';
import {
    DeclarationCodesTable,
    HeldElsewhere,
    HOLDING_STATUSES,
    HoldingStatus,
    IncomeGroup,
    PayerAsset,
    ReportedAsset,
    ReportWindow,
    TaxReport,
    TaxReportAsset,
    TaxReportHolder,
    YearRange
} from '../domain/tax-report.types';
import { TaxReportClockPort } from '../ports/tax-report-clock.port';
import { TaxReportFactsPort } from '../ports/tax-report-facts.port';
import { TaxReportLogService } from '../services/tax-report-log.service';

interface Subjects {
    readonly assets: Map<string, ReportedAsset>;
    readonly elsewhere: HeldElsewhere[];
    readonly payers: Map<string, PayerAsset>;
}

function firstTradeDateOf(operations: readonly LedgerOperation[]): string | null {
    return operations.reduce<string | null>(
        (first: string | null, operation: LedgerOperation): string | null =>
            first === null || operation.tradeDate < first ? operation.tradeDate : first,
        null
    );
}

function heldOf(position: Position): HeldPosition {
    return {
        assetId: position.assetId,
        holderUserId: position.holderUserId,
        quantity: position.quantity,
        averagePrice: position.averagePrice
    };
}

function countOf(holders: readonly TaxReportHolder[], status: HoldingStatus): number {
    return holders
        .flatMap((holder: TaxReportHolder): readonly TaxReportAsset[] => holder.assets)
        .filter((asset: TaxReportAsset): boolean => asset.status === status).length;
}

function incomePayersOf(holders: readonly TaxReportHolder[]): number {
    return holders
        .flatMap((holder: TaxReportHolder): readonly IncomeGroup[] => holder.income.groups)
        .reduce((total: number, group: IncomeGroup): number => total + group.payers.length, 0);
}

@Injectable()
export class TaxReportApplication {
    public constructor(
        private readonly operations: InvestmentOperationsReaderService,
        private readonly positions: PositionReaderService,
        private readonly history: PositionHistoryService,
        private readonly catalog: AssetCatalogService,
        private readonly timezone: CompanyTimezoneService,
        private readonly clock: TaxReportClockPort,
        private readonly facts: TaxReportFactsPort,
        private readonly log: TaxReportLogService
    ) {}

    public async report(year: number, filter: HolderFilter): Promise<TaxReport> {
        const startedAt: number = Date.now();
        const today: string = await this.timezone.todayInCompany(this.clock.now());
        const ledger: LedgerOperation[] = await this.operations.ledger();
        const range: YearRange = yearRangeOf(firstTradeDateOf(ledger), today);
        if (!isWithin(range, year)) {
            throw new TaxReportYearOutOfRangeError(year, range);
        }
        const window: ReportWindow = windowOf(year, today);
        const operations: LedgerOperation[] = ledger.filter((operation: LedgerOperation): boolean =>
            matchesHolder(filter, operation.holderUserId)
        );
        const positions: HeldPosition[] = (await this.positions.listForCompany(filter))
            .filter((position: Position): boolean => !position.isSample)
            .map(heldOf);
        const subjects: Subjects = await this.subjectsOf(operations, positions, filter);
        const codes: DeclarationCodesTable = codesTableFor(year);
        const holders: TaxReportHolder[] = holdersOf(this.history, { window, operations, positions, codes, ...subjects });
        this.logBuilt(window, holders, ledger.length, startedAt);
        return { year, partial: window.partial, ...range, codesFrom: codesFromOf(year, codes), holders };
    }

    private async subjectsOf(
        operations: readonly LedgerOperation[],
        positions: readonly HeldPosition[],
        filter: HolderFilter
    ): Promise<Subjects> {
        const catalog: Map<string, CatalogAsset> = await this.catalogOf([...operations, ...positions]);
        const [assets, titles]: [Map<string, ReportedAsset>, HeldElsewhere[]] = await Promise.all([
            this.reportedAssets([...catalog.values()]),
            this.facts.fixedIncomeTitles(filter)
        ]);
        return { assets, elsewhere: [...heldElsewhereOf(positions, catalog), ...titles], payers: payersOf(catalog, assets) };
    }

    private async catalogOf(subjects: readonly { readonly assetId: string }[]): Promise<Map<string, CatalogAsset>> {
        const ids: string[] = [...new Set(subjects.map((subject: { readonly assetId: string }): string => subject.assetId))];
        const assets: Asset[] = ids.length === 0 ? [] : await this.catalog.findManyByIds(ids);
        return new Map(assets.map((asset: Asset): [string, CatalogAsset] => [asset.id, asset]));
    }

    private async reportedAssets(catalog: readonly CatalogAsset[]): Promise<Map<string, ReportedAsset>> {
        const facts: IssuerFacts = {
            cnpjs: await this.facts.issuerCnpjs(linkedAssetIds(catalog)),
            etfOf: (symbol: string) => this.catalog.curatedEtfOf(symbol)
        };
        return new Map(
            catalog
                .map((asset: CatalogAsset): ReportedAsset | null => reportedAssetOf(asset, facts))
                .filter((asset: ReportedAsset | null): asset is ReportedAsset => asset !== null)
                .map((asset: ReportedAsset): [string, ReportedAsset] => [asset.id, asset])
        );
    }

    private logBuilt(window: ReportWindow, holders: readonly TaxReportHolder[], operations: number, startedAt: number): void {
        this.log.built({
            year: window.year,
            partial: window.partial,
            holders: holders.length,
            assets: holders.reduce((total: number, holder: TaxReportHolder): number => total + holder.assets.length, 0),
            verified: countOf(holders, HOLDING_STATUSES.verified),
            incompleteHistory: countOf(holders, HOLDING_STATUSES.incompleteHistory),
            noHistory: countOf(holders, HOLDING_STATUSES.noHistory),
            operations,
            incomePayers: incomePayersOf(holders),
            durationMs: Date.now() - startedAt
        });
    }
}
