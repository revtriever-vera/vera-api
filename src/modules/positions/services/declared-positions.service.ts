import { Injectable } from '@nestjs/common';
import { ClassAssignmentService } from '../../allocation/services/class-assignment.service';
import { ClassResolverService } from '../../allocation/services/class-resolver.service';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { PositionDomain } from '../domain/position.domain';
import { PositionLimitReachedError } from '../domain/positions.errors';
import { DeclaredPosition, DeclaredPositionData, MAX_POSITIONS_PER_COMPANY } from '../domain/positions.types';

export interface Declaration {
    readonly data: DeclaredPositionData;
    readonly classKey: string | null;
}

export function subjectOf(position: Pick<DeclaredPosition, 'typeGroup'>): 'fixed_income' | 'position' {
    return position.typeGroup === 'fixed_income' ? 'fixed_income' : 'position';
}

@Injectable()
export class DeclaredPositionsService extends AccountDataExporterPort {
    public readonly area: string = 'declaredPositions';

    public constructor(
        private readonly positions: PositionDomain,
        private readonly resolver: ClassResolverService,
        private readonly assignments: ClassAssignmentService
    ) {
        super();
    }

    public async save(rows: readonly Declaration[]): Promise<void> {
        if ((await this.positions.countAll()) + rows.length > MAX_POSITIONS_PER_COMPANY) {
            throw new PositionLimitReachedError(MAX_POSITIONS_PER_COMPANY);
        }
        const classes: Map<string, string> = new Map();
        for (const { data, classKey } of rows) {
            const saved: DeclaredPosition = await this.positions.declare(data);
            if (classKey === null) {
                continue;
            }
            const id: string = classes.get(classKey) ?? (await this.resolver.resolveBySystemKey(classKey)).id;
            classes.set(classKey, id);
            await this.assignments.assign(subjectOf(saved), saved.id, id);
        }
    }

    public async exportAll(): Promise<DeclaredPositionData[]> {
        return (await this.positions.listDeclared()).map((row: DeclaredPosition): DeclaredPositionData => ({
            product: row.product,
            institution: row.institution,
            amountCents: Number(row.amountCents),
            currency: row.currency,
            typeGroup: row.typeGroup,
            assetId: row.assetId
        }));
    }
}
