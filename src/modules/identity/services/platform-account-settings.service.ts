import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { CompanyDomain } from '../domain/company.domain';
import { PlatformOnlyError } from '../domain/identity.errors';
import { NewVeraChange, NewVeraChangeInput } from '../domain/identity.types';
import { PlatformAuditRecorderService } from './platform-audit-recorder.service';

export type { NewVeraChange };

@Injectable()
export class PlatformAccountSettingsService {
    public constructor(
        private readonly companies: CompanyDomain,
        private readonly audit: PlatformAuditRecorderService,
        private readonly context: AppContext
    ) {}

    @UsingTransaction()
    public async changeNewVera(companyId: string, input: NewVeraChangeInput): Promise<NewVeraChange | null> {
        const { platform, userId } = this.context.get();
        if (platform !== true || !userId) {
            throw new PlatformOnlyError();
        }
        const change: NewVeraChange | null = await this.companies.changeNewVera(companyId, input);
        if (change && change.previousEnabled !== change.enabled) {
            await this.audit.accountNewVeraChanged(userId, companyId, { previousEnabled: change.previousEnabled, enabled: change.enabled });
        }
        return change;
    }
}
