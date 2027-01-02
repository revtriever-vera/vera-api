import { Injectable } from '@nestjs/common';
import { HolderFilter } from '../../../shared/holder/holder-filter';
import { PositionDomain } from '../domain/position.domain';
import { Position } from '../domain/positions.types';

export type { Position };

@Injectable()
export class PositionReaderService {
    public constructor(private readonly positions: PositionDomain) {}

    public async listForCompany(filter: HolderFilter): Promise<readonly Position[]> {
        return this.positions.listByHolder(filter);
    }

    public async findRealById(id: string): Promise<Position | null> {
        const position: Position | null = await this.positions.findById(id);
        return position === null || position.isSample ? null : position;
    }

    public async companyIdsWithRealPositions(): Promise<readonly string[]> {
        return this.positions.listCompanyIdsWithRealAcrossTenants();
    }
}
