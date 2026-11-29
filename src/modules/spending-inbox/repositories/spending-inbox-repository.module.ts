import { Module } from '@nestjs/common';
import { ContextModule } from '../../../core/context/context.module';
import { DatabaseModule } from '../../../core/database/database.module';
import { InboxAddressesRepository } from './inbox-addresses.repository';
import { InboxAttachmentsRepository } from './inbox-attachments.repository';
import { InboxItemsRepository } from './inbox-items.repository';
import { InboxSendersRepository } from './inbox-senders.repository';

@Module({
    imports: [DatabaseModule, ContextModule],
    providers: [InboxAddressesRepository, InboxSendersRepository, InboxItemsRepository, InboxAttachmentsRepository],
    exports: [InboxAddressesRepository, InboxSendersRepository, InboxItemsRepository, InboxAttachmentsRepository]
})
export class SpendingInboxRepositoryModule {}
