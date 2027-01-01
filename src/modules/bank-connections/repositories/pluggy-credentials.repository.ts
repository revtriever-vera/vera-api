import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';

const ERASE_BATCH: number = 100;

@Injectable()
export class PluggyCredentialsRepository extends TenantRepository<'PluggyCredentials'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'PluggyCredentials');
    }

    public async eraseAll(): Promise<number> {
        return this.hardDeleteWhere({}, ERASE_BATCH);
    }
}
