import { Injectable } from '@nestjs/common';
import { HolderFilter } from '../../../shared/holder/holder-filter';
import { FixedIncomeTitleDomain } from '../domain/fixed-income-title.domain';
import { FixedIncomeTitle } from '../domain/fixed-income.types';

export type { FixedIncomeTitle };

@Injectable()
export class FixedIncomeTitleReaderService {
    public constructor(private readonly titles: FixedIncomeTitleDomain) {}

    public async listRealByHolder(filter: HolderFilter): Promise<FixedIncomeTitle[]> {
        return (await this.titles.listByHolder(filter)).filter((title: FixedIncomeTitle): boolean => !title.isSample);
    }

    public async findRealById(id: string): Promise<FixedIncomeTitle | null> {
        const title: FixedIncomeTitle | null = await this.titles.findById(id);
        return title === null || title.isSample ? null : title;
    }
}
