import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { AssetPeriodClosesRepository } from '../repositories/asset-period-closes.repository';
import { PeriodCloseWrite, StoredPeriodClose } from './market-data.types';

@Injectable()
export class AssetPeriodCloseDomain {
    public constructor(private readonly closes: AssetPeriodClosesRepository) {}

    public async stored(assetIds: readonly string[], periodKind: string, periodEnds: readonly string[]): Promise<StoredPeriodClose[]> {
        return this.closes.listFor(assetIds, periodKind, periodEnds);
    }

    public async record(rows: readonly PeriodCloseWrite[], at: Date): Promise<number> {
        return rows.length === 0 ? 0 : this.closes.insertMissing(rows, at);
    }

    public async pruneBefore(cutoff: string): Promise<number> {
        return this.closes.pruneBefore(DateUtil.startOfDayUtc(cutoff));
    }
}
