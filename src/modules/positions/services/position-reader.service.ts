import { Injectable } from '@nestjs/common';
import { HolderFilter, matchesHolder } from '../../../shared/holder/holder-filter';
import { PositionDomain } from '../domain/position.domain';
import { DeclaredPosition, Position } from '../domain/positions.types';

export type { DeclaredPosition, Position };

@Injectable()
export class PositionReaderService {
    public constructor(private readonly positions: PositionDomain) {}

    public async declaredForCompany(filter: HolderFilter): Promise<readonly DeclaredPosition[]> {
        return matchesHolder(filter, null) ? this.positions.listDeclared() : [];
    }

    public async listForCompany(filter: HolderFilter): Promise<readonly Position[]> {
        return this.positions.listByHolder(filter);
    }

    public async companyIdsWithRealPositions(): Promise<readonly string[]> {
        return this.positions.listCompanyIdsWithRealAcrossTenants();
    }
}
