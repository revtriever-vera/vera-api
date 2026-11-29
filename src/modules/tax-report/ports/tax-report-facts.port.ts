import { HolderFilter } from '../../../shared/holder/holder-filter';
import { HeldElsewhere } from '../domain/tax-report.types';

export abstract class TaxReportFactsPort {
    public abstract issuerCnpjs(assetIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
    public abstract fixedIncomeTitles(filter: HolderFilter): Promise<HeldElsewhere[]>;
}
