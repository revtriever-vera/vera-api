import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { DateUtil } from '../../../shared/utils/date.util';
import { DecimalUtil, decimalStringOf } from '../../../shared/utils/decimal.util';
import { ClassAssignment, ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { AssetClass, ClassReaderService } from '../../allocation/services/class-reader.service';
import { Asset } from '../../catalog/services/asset-catalog.service';
import { FixedIncomeTitle, FixedIncomeTitleReaderService } from '../../fixed-income/services/fixed-income-title-reader.service';
import { FixedIncomeValuationService, ValuedTitle } from '../../fixed-income/services/fixed-income-valuation.service';
import { Position, PositionReaderService } from '../../positions/services/position-reader.service';
import { buildBrlHoldings } from '../domain/brl-holdings';
import { resolveHoldingGroup } from '../domain/holding-group';
import { positionSnapshotOf, titleSnapshotOf } from '../domain/holding-snapshot';
import {
    BRL_CURRENCY,
    BrlSourceAsset,
    BrlSourceAssignment,
    BrlSourcePosition,
    BrlSourceTitle,
    GroupedHolding,
    GroupedHoldingsSnapshot,
    GroupedTitleDetails,
    HoldingClassRef,
    HoldingTarget,
    InvestmentGroup
} from '../domain/holding-groups.types';
import { FIXED_INCOME_TYPE_GROUP, HOLDING_KINDS, HoldingKind, INDEX_DATA_MISSING_STATUS, PortfolioRate } from '../domain/portfolio.types';
import { AssetPricing, HoldingMarketLoaderService } from './holding-market-loader.service';

export { BRL_CURRENCY, GROUPED_HOLDING_VALUE_SOURCES, INVESTMENT_GROUPS } from '../domain/holding-groups.types';
export { resolveClassGroup } from '../domain/holding-group';
export { positionSnapshotOf, sameHoldingSnapshot, titleSnapshotOf } from '../domain/holding-snapshot';
export type {
    GroupedHolding,
    GroupedHoldingsSnapshot,
    GroupedTitleDetails,
    GroupedHoldingValueSource,
    HoldingClassRef,
    HoldingSnapshot,
    HoldingTarget,
    InvestmentGroup
} from '../domain/holding-groups.types';
export type { HoldingKind, PortfolioRate } from '../domain/portfolio.types';

type SnapshotTuple = [readonly Position[], readonly ValuedTitle[], readonly AssetClass[], readonly ClassAssignment[]];
type FilterTuple = [readonly Position[], FixedIncomeTitle[], readonly AssetClass[], readonly ClassAssignment[]];
type PositionTargetTuple = [Asset | null, string | null, readonly AssetClass[]];

interface GroupFilterInputs {
    readonly positions: readonly Position[];
    readonly titles: readonly FixedIncomeTitle[];
    readonly assets: readonly Asset[];
    readonly classes: readonly HoldingClassRef[];
    readonly assignments: readonly BrlSourceAssignment[];
}

interface BuildHoldingsInput {
    readonly positions: readonly Position[];
    readonly assets: readonly Asset[];
    readonly pricing: AssetPricing;
    readonly valuedTitles: readonly ValuedTitle[];
    readonly classes: readonly HoldingClassRef[];
    readonly assignments: readonly BrlSourceAssignment[];
    readonly usdRate: PortfolioRate | null;
}

function titleDetailsOf(entry: ValuedTitle): [string, GroupedTitleDetails] {
    const { id, kind, holderUserId, issuerId, currency } = entry.title;
    return [id, { kind, holderUserId, issuerId, currency, matured: entry.valuation.matured }];
}

function onlyHolderOf(positions: readonly Position[], titles: readonly ValuedTitle[]): string | null {
    const holders: Set<string | null> = new Set([
        ...positions.map((position: Position): string | null => position.holderUserId),
        ...titles.map((entry: ValuedTitle): string | null => entry.title.holderUserId)
    ]);
    holders.delete(null);
    return holders.size === 1 ? ([...holders][0] ?? null) : null;
}

function isRealHeldPosition(position: Position): boolean {
    return !position.isSample && !DecimalUtil.of(position.quantity).isZero();
}

function toClassRef(item: AssetClass): HoldingClassRef {
    return { id: item.id, systemKey: item.systemKey, aliasKeys: item.aliasKeys };
}

function toAssignment(item: ClassAssignment): BrlSourceAssignment {
    return { subjectType: item.subjectType, subjectId: item.subjectId, classId: item.classId };
}

function toSourcePosition(position: Position): BrlSourcePosition {
    return {
        id: position.id,
        assetId: position.assetId,
        quantity: decimalStringOf(position.quantity),
        averagePrice: position.averagePrice === null ? null : decimalStringOf(position.averagePrice),
        isSample: position.isSample
    };
}

function toSourceAsset(asset: Asset): BrlSourceAsset {
    return {
        id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        market: asset.market,
        typeGroup: asset.typeGroup,
        suggestedClassKey: asset.suggestedClassKey,
        currency: asset.currency,
        quantityDecimals: asset.quantityDecimals,
        dollarExposure: asset.dollarExposure,
        assetKind: asset.kind
    };
}

function assignedClassOf(
    classesById: ReadonlyMap<string, HoldingClassRef>,
    classIdByHolding: ReadonlyMap<string, string>,
    subjectType: string,
    subjectId: string
): HoldingClassRef | null {
    const classId: string | undefined = classIdByHolding.get(`${subjectType}:${subjectId}`);
    return classId === undefined ? null : (classesById.get(classId) ?? null);
}

function indexClasses(classes: readonly HoldingClassRef[]): ReadonlyMap<string, HoldingClassRef> {
    return new Map<string, HoldingClassRef>(classes.map((item: HoldingClassRef): [string, HoldingClassRef] => [item.id, item]));
}

function indexAssignments(assignments: readonly BrlSourceAssignment[]): ReadonlyMap<string, string> {
    return new Map<string, string>(
        assignments.map((item: BrlSourceAssignment): [string, string] => [`${item.subjectType}:${item.subjectId}`, item.classId])
    );
}

function filterPositionsInGroup(inputs: GroupFilterInputs, group: InvestmentGroup): Position[] {
    const classesById: ReadonlyMap<string, HoldingClassRef> = indexClasses(inputs.classes);
    const classByHolding: ReadonlyMap<string, string> = indexAssignments(inputs.assignments);
    const assetsById: ReadonlyMap<string, Asset> = new Map<string, Asset>(
        inputs.assets.map((asset: Asset): [string, Asset] => [asset.id, asset])
    );
    return inputs.positions.filter((position: Position): boolean => {
        const asset: Asset | undefined = assetsById.get(position.assetId);
        if (asset === undefined) {
            return false;
        }
        const assignedClass: HoldingClassRef | null = assignedClassOf(classesById, classByHolding, HOLDING_KINDS.position, position.id);
        return resolveHoldingGroup({ assignedClass, suggestedClassKey: asset.suggestedClassKey, typeGroup: asset.typeGroup }) === group;
    });
}

function filterTitlesInGroup(inputs: GroupFilterInputs, group: InvestmentGroup): FixedIncomeTitle[] {
    const classesById: ReadonlyMap<string, HoldingClassRef> = indexClasses(inputs.classes);
    const classByHolding: ReadonlyMap<string, string> = indexAssignments(inputs.assignments);
    return inputs.titles.filter((title: FixedIncomeTitle): boolean => {
        const assignedClass: HoldingClassRef | null = assignedClassOf(classesById, classByHolding, HOLDING_KINDS.fixedIncome, title.id);
        return resolveHoldingGroup({ assignedClass, suggestedClassKey: null, typeGroup: FIXED_INCOME_TYPE_GROUP }) === group;
    });
}

function toPositionTarget(position: Position, asset: Asset, assignedClass: HoldingClassRef | null): HoldingTarget {
    const group: InvestmentGroup = resolveHoldingGroup({
        assignedClass,
        suggestedClassKey: asset.suggestedClassKey,
        typeGroup: asset.typeGroup
    });
    return {
        kind: HOLDING_KINDS.position,
        id: position.id,
        group,
        name: asset.name,
        symbol: asset.symbol,
        snapshot: positionSnapshotOf(position.quantity, position.averagePrice)
    };
}

function positionTargetsOf(inputs: GroupFilterInputs): HoldingTarget[] {
    const classesById: ReadonlyMap<string, HoldingClassRef> = indexClasses(inputs.classes);
    const classByHolding: ReadonlyMap<string, string> = indexAssignments(inputs.assignments);
    const assetsById: ReadonlyMap<string, Asset> = new Map<string, Asset>(
        inputs.assets.map((asset: Asset): [string, Asset] => [asset.id, asset])
    );
    return inputs.positions.flatMap((position: Position): HoldingTarget[] => {
        const asset: Asset | undefined = assetsById.get(position.assetId);
        if (asset === undefined) {
            return [];
        }
        const assignedClass: HoldingClassRef | null = assignedClassOf(classesById, classByHolding, HOLDING_KINDS.position, position.id);
        return [toPositionTarget(position, asset, assignedClass)];
    });
}

function toTitleTarget(title: FixedIncomeTitle, assignedClass: HoldingClassRef | null): HoldingTarget {
    const group: InvestmentGroup = resolveHoldingGroup({
        assignedClass,
        suggestedClassKey: null,
        typeGroup: FIXED_INCOME_TYPE_GROUP
    });
    return {
        kind: HOLDING_KINDS.fixedIncome,
        id: title.id,
        group,
        name: title.name,
        symbol: null,
        snapshot: titleSnapshotOf(title.appliedMinor, title.appliedAt, title.currency)
    };
}

function titleTargetsOf(inputs: GroupFilterInputs): HoldingTarget[] {
    const classesById: ReadonlyMap<string, HoldingClassRef> = indexClasses(inputs.classes);
    const classByHolding: ReadonlyMap<string, string> = indexAssignments(inputs.assignments);
    return inputs.titles.map((title: FixedIncomeTitle): HoldingTarget => {
        const assignedClass: HoldingClassRef | null = assignedClassOf(classesById, classByHolding, HOLDING_KINDS.fixedIncome, title.id);
        return toTitleTarget(title, assignedClass);
    });
}

function classRefById(classes: readonly AssetClass[], classId: string | null): HoldingClassRef | null {
    if (classId === null) {
        return null;
    }
    const found: AssetClass | undefined = classes.find((item: AssetClass): boolean => item.id === classId);
    return found === undefined ? null : toClassRef(found);
}

@Injectable()
export class HoldingGroupsService {
    public constructor(
        private readonly positions: PositionReaderService,
        private readonly titles: FixedIncomeTitleReaderService,
        private readonly fixedIncome: FixedIncomeValuationService,
        private readonly market: HoldingMarketLoaderService,
        private readonly classes: ClassReaderService,
        private readonly assignments: ClassAssignmentService
    ) {}

    public async load(now: Date = new Date()): Promise<GroupedHoldingsSnapshot> {
        const [rawPositions, valuedTitles, rawClasses, rawAssignments]: SnapshotTuple = await Promise.all([
            this.positions.listForCompany(ANY_HOLDER),
            this.fixedIncome.valueAll(now, ANY_HOLDER),
            this.classes.listForCompany(),
            this.assignments.listForCompany()
        ]);
        const positions: Position[] = rawPositions.filter(isRealHeldPosition);
        const titles: ValuedTitle[] = valuedTitles.filter((entry: ValuedTitle): boolean => !entry.title.isSample);
        const assets: Asset[] = await this.market.findAssets(positions.map((position: Position): string => position.assetId));
        return this.assembleSnapshot(positions, assets, titles, rawClasses, rawAssignments, now);
    }

    public async listInGroup(group: InvestmentGroup, now: Date = new Date()): Promise<readonly GroupedHolding[]> {
        const inputs: GroupFilterInputs = await this.loadFilterInputs();
        const groupPositions: Position[] = filterPositionsInGroup(inputs, group);
        const groupTitles: FixedIncomeTitle[] = filterTitlesInGroup(inputs, group);
        if (groupPositions.length === 0 && groupTitles.length === 0) {
            return [];
        }
        return this.valueGroupSelection(groupPositions, groupTitles, inputs, now);
    }

    public async listTargets(): Promise<readonly HoldingTarget[]> {
        const inputs: GroupFilterInputs = await this.loadFilterInputs();
        return [...positionTargetsOf(inputs), ...titleTargetsOf(inputs)];
    }

    public async findTarget(kind: HoldingKind, id: string): Promise<HoldingTarget | null> {
        if (kind === HOLDING_KINDS.position) {
            return this.findPositionTarget(id);
        }
        return this.findTitleTarget(id);
    }

    private async loadFilterInputs(): Promise<GroupFilterInputs> {
        const [rawPositions, titles, rawClasses, rawAssignments]: FilterTuple = await Promise.all([
            this.positions.listForCompany(ANY_HOLDER),
            this.titles.listRealByHolder(ANY_HOLDER),
            this.classes.listForCompany(),
            this.assignments.listForCompany()
        ]);
        const positions: Position[] = rawPositions.filter((position: Position): boolean => isRealHeldPosition(position));
        const assets: Asset[] = await this.market.findAssets(positions.map((position: Position): string => position.assetId));
        return {
            positions,
            titles,
            assets,
            classes: rawClasses.map((item: AssetClass): HoldingClassRef => toClassRef(item)),
            assignments: rawAssignments.map((item: ClassAssignment): BrlSourceAssignment => toAssignment(item))
        };
    }

    private async valueGroupSelection(
        groupPositions: readonly Position[],
        groupTitles: readonly FixedIncomeTitle[],
        inputs: GroupFilterInputs,
        now: Date
    ): Promise<readonly GroupedHolding[]> {
        const assetIds: Set<string> = new Set<string>(groupPositions.map((position: Position): string => position.assetId));
        const assets: Asset[] = inputs.assets.filter((asset: Asset): boolean => assetIds.has(asset.id));
        const titleIds: Set<string> = new Set<string>(groupTitles.map((title: FixedIncomeTitle): string => title.id));
        const [pricing, valuedTitles, usdRate]: [AssetPricing, readonly ValuedTitle[], PortfolioRate | null] = await Promise.all([
            this.market.loadPricing(assets, DateUtil.todayInBrazil(now)),
            groupTitles.length === 0 ? Promise.resolve([]) : this.fixedIncome.valueAll(now, ANY_HOLDER),
            this.loadRateIfNeeded(assets, groupTitles, now)
        ]);
        const matchedTitles: ValuedTitle[] = valuedTitles.filter((entry: ValuedTitle): boolean => titleIds.has(entry.title.id));
        return this.buildHoldings({
            positions: groupPositions,
            assets,
            pricing,
            valuedTitles: matchedTitles,
            classes: inputs.classes,
            assignments: inputs.assignments,
            usdRate
        });
    }

    private async loadRateIfNeeded(
        assets: readonly Asset[],
        titles: readonly FixedIncomeTitle[],
        now: Date
    ): Promise<PortfolioRate | null> {
        const needsRate: boolean =
            assets.some((asset: Asset): boolean => asset.currency !== BRL_CURRENCY) ||
            titles.some((title: FixedIncomeTitle): boolean => title.currency !== BRL_CURRENCY);
        if (!needsRate) {
            return null;
        }
        return this.market.loadUsdRate(now);
    }

    private async assembleSnapshot(
        positions: readonly Position[],
        assets: readonly Asset[],
        valuedTitles: readonly ValuedTitle[],
        rawClasses: readonly AssetClass[],
        rawAssignments: readonly ClassAssignment[],
        now: Date
    ): Promise<GroupedHoldingsSnapshot> {
        const asOf: string = DateUtil.todayInBrazil(now);
        const [pricing, usdRate]: [AssetPricing, PortfolioRate | null] = await Promise.all([
            this.market.loadPricing(assets, asOf),
            this.market.loadUsdRate(now)
        ]);
        const holdings: GroupedHolding[] = this.buildHoldings({
            positions,
            assets,
            pricing,
            valuedTitles,
            classes: rawClasses.map((item: AssetClass): HoldingClassRef => toClassRef(item)),
            assignments: rawAssignments.map((item: ClassAssignment): BrlSourceAssignment => toAssignment(item)),
            usdRate
        });
        const onlyHolderUserId: string | null = onlyHolderOf(positions, valuedTitles);
        return { asOf, usdRate, holdings, titles: new Map(valuedTitles.map(titleDetailsOf)), onlyHolderUserId };
    }

    private buildHoldings(input: BuildHoldingsInput): GroupedHolding[] {
        return buildBrlHoldings({
            positions: input.positions.map((position: Position): BrlSourcePosition => toSourcePosition(position)),
            assets: input.assets.map((asset: Asset): BrlSourceAsset => toSourceAsset(asset)),
            quotes: input.pricing.quotes,
            manualPrices: input.pricing.manualPrices,
            titles: input.valuedTitles.map((entry: ValuedTitle): BrlSourceTitle => this.toSourceTitle(entry)),
            classes: input.classes,
            assignments: input.assignments,
            usdRate: input.usdRate
        });
    }

    private toSourceTitle(entry: ValuedTitle): BrlSourceTitle {
        return {
            id: entry.title.id,
            name: entry.title.name,
            titleKind: entry.title.kind,
            bank: this.market.issuerNameOf(entry.title.issuerId),
            appliedMinor: entry.title.appliedMinor,
            appliedAt: entry.title.appliedAt,
            valueMinor: entry.valuation.valueMinor,
            currency: entry.valuation.currency,
            asOf: entry.valuation.asOf,
            estimated: entry.valuation.estimated,
            matured: entry.valuation.matured,
            indexDataMissing: entry.valuation.status === INDEX_DATA_MISSING_STATUS,
            isSample: entry.title.isSample
        };
    }

    private async findPositionTarget(id: string): Promise<HoldingTarget | null> {
        const position: Position | null = await this.positions.findRealById(id);
        if (position === null || DecimalUtil.of(position.quantity).isZero()) {
            return null;
        }
        const [asset, classId, classes]: PositionTargetTuple = await Promise.all([
            this.market.findAsset(position.assetId),
            this.assignments.findClassId(HOLDING_KINDS.position, position.id),
            this.classes.listForCompany()
        ]);
        if (asset === null) {
            return null;
        }
        return toPositionTarget(position, asset, classRefById(classes, classId));
    }

    private async findTitleTarget(id: string): Promise<HoldingTarget | null> {
        const title: FixedIncomeTitle | null = await this.titles.findRealById(id);
        if (title === null) {
            return null;
        }
        const [classId, classes]: [string | null, readonly AssetClass[]] = await Promise.all([
            this.assignments.findClassId(HOLDING_KINDS.fixedIncome, title.id),
            this.classes.listForCompany()
        ]);
        return toTitleTarget(title, classRefById(classes, classId));
    }
}
