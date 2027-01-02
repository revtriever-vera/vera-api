import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { GroupContributionRegistrationsDomain } from '../domain/group-contribution-registrations.domain';
import { GroupContributionsExport } from '../domain/group-contribution-registration.types';

export type { GroupContributionsExport };

@Injectable()
export class GroupContributionsAccountExporter extends AccountDataExporterPort {
    public readonly area: string = 'portfolio-group-contributions';

    public constructor(private readonly registrations: GroupContributionRegistrationsDomain) {
        super();
    }

    @AsCompany()
    public async exportAll(_companyId: string): Promise<GroupContributionsExport> {
        return { registrations: await this.registrations.listForExport() };
    }
}
