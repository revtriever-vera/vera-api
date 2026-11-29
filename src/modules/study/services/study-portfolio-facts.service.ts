import { Injectable } from '@nestjs/common';
import { ANY_HOLDER } from '../../../shared/holder/holder-filter';
import { ConcentrationReaderService, IssuerRow, SOVEREIGN_BR_GROUP } from '../../concentration/services/concentration-reader.service';
import { FgcCoverage, FgcCoverageService, FgcGroup, FgcHolderBlock } from '../../fixed-income-coverage/services/fgc-coverage.service';
import { MaturitiesReaderService, MaturitiesReading, MaturityItem } from '../../fixed-income-schedule/services/maturities-reader.service';
import { ClassSummary, Holding, PortfolioSnapshot, PortfolioSnapshotService } from '../../portfolio/services/portfolio-snapshot.service';
import { ClassFact, FgcGroupFact, IssuerFact, MaturityFact, PortfolioFacts } from '../domain/study-situation.types';
import { isStudyClassKey } from '../domain/study-triggers';

export type { MaturityItem, PortfolioSnapshot };

function classFactOf(item: ClassSummary): ClassFact {
    return {
        classId: item.classId,
        systemKey: item.systemKey,
        displayName: item.displayName,
        shareBps: item.shareBps,
        targetBps: item.targetBps
    };
}

export function portfolioFactsOf(snapshot: PortfolioSnapshot): PortfolioFacts {
    const deviation: PortfolioSnapshot['largestDeviation'] = snapshot.largestDeviation;
    return {
        classes: snapshot.classes.map(classFactOf),
        largestDeviation: deviation === null ? null : { classId: deviation.classId, status: deviation.status }
    };
}

function classKeysByHolding(snapshot: PortfolioSnapshot | null): Map<string, string | null> {
    if (snapshot === null) {
        return new Map<string, string | null>();
    }
    const systemKeys: Map<string, string | null> = new Map<string, string | null>(
        snapshot.classes.map((item: ClassSummary): [string, string | null] => [item.classId, item.systemKey])
    );
    return new Map<string, string | null>(
        snapshot.holdings.map((holding: Holding): [string, string | null] => [
            holding.id,
            holding.classId === null ? null : (systemKeys.get(holding.classId) ?? null)
        ])
    );
}

export function maturityFactsOf(items: readonly MaturityItem[], snapshot: PortfolioSnapshot | null): MaturityFact[] {
    const classKeys: Map<string, string | null> = classKeysByHolding(snapshot);
    return items.map((item: MaturityItem): MaturityFact => {
        const classKey: string | null = classKeys.get(item.id) ?? null;
        return {
            name: item.name,
            maturityDate: item.maturityDate,
            daysToMaturity: item.daysToMaturity,
            classKey: isStudyClassKey(classKey) ? classKey : null
        };
    });
}

@Injectable()
export class StudyPortfolioFactsService {
    public constructor(
        private readonly snapshots: PortfolioSnapshotService,
        private readonly concentration: ConcentrationReaderService,
        private readonly fgc: FgcCoverageService,
        private readonly maturities: MaturitiesReaderService
    ) {}

    public async snapshot(): Promise<PortfolioSnapshot> {
        return this.snapshots.build(ANY_HOLDER);
    }

    public async issuers(): Promise<IssuerFact[]> {
        const rows: readonly IssuerRow[] = (await this.concentration.read()).concentration.byIssuer;
        return rows.map((row: IssuerRow): IssuerFact => ({
            sovereign: row.key === SOVEREIGN_BR_GROUP,
            kind: row.kind,
            name: row.name,
            shareBps: row.shareBps
        }));
    }

    public async fgcGroups(): Promise<FgcGroupFact[]> {
        const coverage: FgcCoverage = await this.fgc.coverage(ANY_HOLDER);
        return coverage.blocks.flatMap((block: FgcHolderBlock): FgcGroupFact[] =>
            block.groups.map((group: FgcGroup): FgcGroupFact => ({ groupName: group.groupName, overMinor: group.overMinor }))
        );
    }

    public async maturityItems(): Promise<MaturityItem[]> {
        const reading: MaturitiesReading = await this.maturities.readAll(ANY_HOLDER);
        return [...reading.items];
    }
}
