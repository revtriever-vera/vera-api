import { Module } from '@nestjs/common';
import { BankConnectionsRepositoryModule } from '../repositories/bank-connections-repository.module';
import { BankConnectionDomain } from './bank-connection.domain';
import { ConnectionLinkDomain } from './connection-link.domain';
import { PendingItemDeletionDomain } from './pending-item-deletion.domain';
import { SyncRunDomain } from './sync-run.domain';

@Module({
    imports: [BankConnectionsRepositoryModule],
    providers: [BankConnectionDomain, ConnectionLinkDomain, SyncRunDomain, PendingItemDeletionDomain],
    exports: [BankConnectionDomain, ConnectionLinkDomain, SyncRunDomain, PendingItemDeletionDomain]
})
export class BankConnectionsDomainModule {}
