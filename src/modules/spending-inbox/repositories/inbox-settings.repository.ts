import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { InboxSettingsRow, SettingsChange } from '../domain/spending-inbox.types';

@Injectable()
export class InboxSettingsRepository extends BareTenantRepository<'InboxSettings'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxSettings');
    }

    public async findOfCompany(): Promise<InboxSettingsRow | null> {
        return this.findOne({});
    }

    public async save(change: SettingsChange): Promise<InboxSettingsRow> {
        const values: { readAttachmentsWithModel: boolean; updatedByUserId: string | null; updatedAt: Date } = {
            readAttachmentsWithModel: change.readAttachmentsWithModel,
            updatedByUserId: change.updatedByUserId,
            updatedAt: change.now
        };
        return this.upsertRow({ id: IdUtil.newId(), companyId: this.companyId, ...values }, { columns: ['companyId'], update: values });
    }
}
