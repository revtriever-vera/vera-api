import { Module } from '@nestjs/common';
import { BankConnectionsRepositoryModule } from '../repositories/bank-connections-repository.module';
import { BankConnectionDomain } from './bank-connection.domain';
import { ConnectionLinkDomain } from './connection-link.domain';
import { PendingItemDeletionDomain } from './pending-item-deletion.domain';
import { PluggyCredentialsDomain } from './pluggy-credentials.domain';
import { SyncRunDomain } from './sync-run.domain';

@Module({
    imports: [BankConnectionsRepositoryModule],
    providers: [PluggyCredentialsDomain, BankConnectionDomain, ConnectionLinkDomain, SyncRunDomain, PendingItemDeletionDomain],
    exports: [PluggyCredentialsDomain, BankConnectionDomain, ConnectionLinkDomain, SyncRunDomain, PendingItemDeletionDomain]
})
export class BankConnectionsDomainModule {}
