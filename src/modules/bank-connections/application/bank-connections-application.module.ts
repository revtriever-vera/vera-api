import { Module } from '@nestjs/common';
import { ConfigModule, ConfigType } from '@nestjs/config';
import { ContextModule } from '../../../core/context/context.module';
import { ObservabilityModule } from '../../../core/observability/observability.module';
import { QueueModule } from '../../../core/queue/queue.module';
import { IdentityApplicationModule } from '../../identity/application/identity-application.module';
import { TransactionsApplicationModule } from '../../transactions/application/transactions-application.module';
import { bankConnectionsConfig } from '../config/bank-connections.config';
import { BankConnectionsDomainModule } from '../domain/bank-connections-domain.module';
import { DisabledMalvoClientDriver } from '../drivers/disabled-malvo-client.driver';
import { LiveMalvoClientDriver } from '../drivers/live-malvo-client.driver';
import { MockMalvoClientDriver } from '../drivers/mock-malvo-client.driver';
import { ObservedMalvoClient } from '../drivers/observed-malvo-client';
import { MalvoClientPort } from '../ports/malvo-client.port';
import { AuthorizationCheckPublisherService } from '../services/authorization-check-publisher.service';
import { BankConnectionLockService } from '../services/bank-connection-lock.service';
import { BankConnectionReaderService } from '../services/bank-connection-reader.service';
import { BankConnectionsAccountEraser } from '../services/bank-connections-account.eraser';
import { BankConnectionsAccountPresence } from '../services/bank-connections-account.presence';
import { BankConnectionsExporter } from '../services/bank-connections.exporter';
import { BankConnectionsLogService } from '../services/bank-connections-log.service';
import { BankConnectionsMetricsService } from '../services/bank-connections-metrics.service';
import { BankSyncPublisherService } from '../services/bank-sync-publisher.service';
import { BanksOnboardingSummary } from '../services/banks-onboarding.summary';
import { ConnectionAuthorizationService } from '../services/connection-authorization.service';
import { ConnectionCheckService } from '../services/connection-check.service';
import { ConnectionDataSyncService } from '../services/connection-data-sync.service';
import { ConnectionViewService } from '../services/connection-view.service';
import { MalvoAccountSyncService } from '../services/malvo-account-sync.service';
import { MalvoAuthenticatorService } from '../services/malvo-authenticator.service';
import { MalvoAvailabilityService } from '../services/malvo-availability.service';
import { MalvoInstitutionsService } from '../services/malvo-institutions.service';
import { MalvoItemDeletionService } from '../services/malvo-item-deletion.service';
import { MalvoTransactionSyncService } from '../services/malvo-transaction-sync.service';
import { MalvoWebhookVerifierService } from '../services/malvo-webhook-verifier.service';
import { MalvoWebhookService } from '../services/malvo-webhook.service';
import { PluggyCredentialsEraser } from '../services/pluggy-credentials.eraser';
import { ConnectionSyncApplication } from './connection-sync.application';
import { ConnectionsApplication } from './connections.application';
import { MalvoWebhookApplication } from './malvo-webhook.application';
import { ManualSyncApplication } from './manual-sync.application';
import { SyncFanoutApplication } from './sync-fanout.application';

function malvoClientOf(
    config: ConfigType<typeof bankConnectionsConfig>,
    live: LiveMalvoClientDriver,
    mock: MockMalvoClientDriver,
    disabled: DisabledMalvoClientDriver,
    logs: BankConnectionsLogService,
    metrics: BankConnectionsMetricsService
): MalvoClientPort {
    if (config.MALVO_DRIVER === 'off') {
        return disabled;
    }
    return new ObservedMalvoClient(config.MALVO_DRIVER === 'mock' ? mock : live, logs, metrics);
}

@Module({
    imports: [
        ConfigModule.forFeature(bankConnectionsConfig),
        BankConnectionsDomainModule,
        TransactionsApplicationModule,
        IdentityApplicationModule,
        ContextModule,
        QueueModule,
        ObservabilityModule
    ],
    providers: [
        ConnectionsApplication,
        ConnectionSyncApplication,
        SyncFanoutApplication,
        ManualSyncApplication,
        MalvoWebhookApplication,
        MalvoAccountSyncService,
        ConnectionDataSyncService,
        MalvoTransactionSyncService,
        MalvoWebhookVerifierService,
        MalvoWebhookService,
        BankConnectionsLogService,
        BankConnectionsMetricsService,
        MalvoAuthenticatorService,
        MalvoAvailabilityService,
        MalvoInstitutionsService,
        MalvoItemDeletionService,
        AuthorizationCheckPublisherService,
        BankConnectionLockService,
        ConnectionAuthorizationService,
        ConnectionCheckService,
        BankSyncPublisherService,
        ConnectionViewService,
        BankConnectionReaderService,
        BankConnectionsAccountEraser,
        BankConnectionsAccountPresence,
        PluggyCredentialsEraser,
        BankConnectionsExporter,
        BanksOnboardingSummary,
        LiveMalvoClientDriver,
        MockMalvoClientDriver,
        DisabledMalvoClientDriver,
        {
            provide: MalvoClientPort,
            inject: [
                bankConnectionsConfig.KEY,
                LiveMalvoClientDriver,
                MockMalvoClientDriver,
                DisabledMalvoClientDriver,
                BankConnectionsLogService,
                BankConnectionsMetricsService
            ],
            useFactory: malvoClientOf
        }
    ],
    exports: [
        ConnectionsApplication,
        ConnectionSyncApplication,
        SyncFanoutApplication,
        ManualSyncApplication,
        MalvoWebhookApplication,
        BankConnectionLockService,
        BankConnectionReaderService,
        MalvoAvailabilityService,
        MalvoClientPort
    ]
})
export class BankConnectionsApplicationModule {}
