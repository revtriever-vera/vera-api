import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetItem, GroupTargetsState, PendingGroupTargetsChange } from '../domain/group-targets.types';

export interface GroupTargetsExport {
    readonly targets: GroupTargetItem[] | null;
    readonly updatedAt: string | null;
    readonly pendingChange: PendingGroupTargetsChange | null;
}

@Injectable()
export class GroupTargetsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'portfolio-group-targets';

    public constructor(private readonly targets: GroupTargetsDomain) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<GroupTargetsExport> {
        const [current, pendingChange]: [GroupTargetsState | null, PendingGroupTargetsChange | null] = await Promise.all([
            this.targets.findCurrent(),
            this.targets.pendingChange()
        ]);
        return {
            targets: current?.targets ?? null,
            updatedAt: current?.updatedAt ?? null,
            pendingChange
        };
    }
}
