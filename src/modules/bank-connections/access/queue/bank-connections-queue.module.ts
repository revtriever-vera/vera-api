import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { QueueModule } from '../../../../core/queue/queue.module';
import { BankConnectionsApplicationModule } from '../../application/bank-connections-application.module';
import { bankConnectionsConfig } from '../../config/bank-connections.config';
import { AuthorizationCheckHandler } from './authorization-check.handler';
import { ConnectionSyncHandler } from './connection-sync.handler';
import { ItemDeletionHandler } from './item-deletion.handler';
import { LegacyPluggyItemHandler } from './legacy-pluggy-item.handler';
import { MalvoWebhookHandler } from './malvo-webhook.handler';

@Module({
    imports: [BankConnectionsApplicationModule, QueueModule, ConfigModule.forFeature(bankConnectionsConfig)],
    providers: [ConnectionSyncHandler, AuthorizationCheckHandler, ItemDeletionHandler, MalvoWebhookHandler, LegacyPluggyItemHandler]
})
export class BankConnectionsQueueModule {}
