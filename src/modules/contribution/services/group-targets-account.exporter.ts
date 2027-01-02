import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { GroupTargetsDomain } from '../domain/group-targets.domain';
import { GroupTargetsExport } from '../domain/group-targets.types';

export type { GroupTargetsExport };

@Injectable()
export class GroupTargetsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'portfolio-group-targets';

    public constructor(private readonly targets: GroupTargetsDomain) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<GroupTargetsExport> {
        return this.targets.findCurrentForExport();
    }
}
