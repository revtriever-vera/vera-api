import { Injectable } from '@nestjs/common';
import { DateUtil } from '../../../shared/utils/date.util';
import { PortfolioGroupContributionsRepository } from '../repositories/portfolio-group-contributions.repository';
import { storedContributionAllocationsSchema } from '../validation/group-contribution-register.schemas';
import { registrationExportItemOf } from './group-contribution-registration';
import {
    GroupContributionExportItem,
    GroupContributionRegistration,
    GroupContributionRow,
    RecordGroupContributionInput
} from './group-contribution-registration.types';

function isoDateOf(value: Date): string {
    return DateUtil.onlyLocalDateString(value).padStart(10, '0');
}

function registrationOf(row: GroupContributionRow): GroupContributionRegistration {
    return {
        id: row.id,
        requestId: row.requestId,
        changeId: row.changeId,
        amountMinor: Number(row.amountMinor),
        valueDate: isoDateOf(row.valueDate),
        requestedValueDate: row.requestedValueDate === null ? null : isoDateOf(row.requestedValueDate),
        totalBeforeMinor: Number(row.totalBeforeMinor),
        totalAfterMinor: Number(row.totalAfterMinor),
        allocations: storedContributionAllocationsSchema.parse(row.allocations),
        createdAt: row.createdAt.toISOString(),
        undoneAt: row.undoneAt?.toISOString() ?? null
    };
}

@Injectable()
export class GroupContributionRegistrationsDomain {
    public constructor(private readonly repository: PortfolioGroupContributionsRepository) {}

    public async lockWrites(): Promise<void> {
        await this.repository.lockCompany();
    }

    public async findByRequestId(requestId: string): Promise<GroupContributionRegistration | null> {
        const row: GroupContributionRow | null = await this.repository.findByRequestId(requestId);
        return row === null ? null : registrationOf(row);
    }

    public async findByChangeId(changeId: string): Promise<GroupContributionRegistration | null> {
        const row: GroupContributionRow | null = await this.repository.findByChangeId(changeId);
        return row === null ? null : registrationOf(row);
    }

    public async record(input: RecordGroupContributionInput): Promise<GroupContributionRegistration> {
        const row: GroupContributionRow = await this.repository.insert({
            requestId: input.requestId,
            changeId: input.changeId,
            amountMinor: input.amountMinor,
            valueDate: input.valueDate,
            requestedValueDate: input.requestedValueDate,
            totalBeforeMinor: input.totalBeforeMinor,
            totalAfterMinor: input.totalAfterMinor,
            allocations: JSON.stringify(input.allocations)
        });
        return registrationOf(row);
    }

    public async markUndone(id: string): Promise<void> {
        await this.repository.markUndone(id);
    }

    public async listForExport(): Promise<GroupContributionExportItem[]> {
        const rows: GroupContributionRow[] = await this.repository.listForExport();
        return rows.map((row: GroupContributionRow): GroupContributionExportItem => registrationExportItemOf(registrationOf(row)));
    }
}
