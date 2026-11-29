import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { InboxAddress, NewInboxAddress } from '../domain/spending-inbox.types';

type AddressSecret = Pick<NewInboxAddress, 'seed' | 'codeHash'>;

@Injectable()
export class InboxAddressesRepository extends BareTenantRepository<'InboxAddresses'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxAddresses');
    }

    public async findOfCompany(): Promise<InboxAddress | null> {
        return this.findOne({});
    }

    public async createIfMissing(secret: AddressSecret): Promise<InboxAddress | null> {
        const row: InboxAddress | undefined = await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, ...secret })
            .onConflict((conflict) => conflict.column('companyId').doNothing())
            .returningAll()
            .executeTakeFirst();
        return row ?? null;
    }

    public async replaceSecret(secret: AddressSecret, now: Date): Promise<InboxAddress | null> {
        const rows: InboxAddress[] = await this.updateManyRows({}, { ...secret, rotatedAt: now, updatedAt: now });
        return rows[0] ?? null;
    }

    public async setEnabled(enabled: boolean, now: Date): Promise<InboxAddress | null> {
        const rows: InboxAddress[] = await this.updateManyRows({}, { enabled, updatedAt: now });
        return rows[0] ?? null;
    }

    public async findByCodeHashAcrossTenants(codeHash: string): Promise<InboxAddress | null> {
        const row: InboxAddress | undefined = await this.selectSkipConstraint()
            .selectAll()
            .where('codeHash', '=', codeHash)
            .executeTakeFirst();
        return row ?? null;
    }
}
