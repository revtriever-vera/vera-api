import { Module } from '@nestjs/common';
import { SpendingInboxRepositoryModule } from '../repositories/spending-inbox-repository.module';
import { InboxAddressDomain } from './inbox-address.domain';
import { InboxAttachmentDomain } from './inbox-attachment.domain';
import { InboxItemDomain } from './inbox-item.domain';
import { InboxSenderDomain } from './inbox-sender.domain';

@Module({
    imports: [SpendingInboxRepositoryModule],
    providers: [InboxAddressDomain, InboxSenderDomain, InboxItemDomain, InboxAttachmentDomain],
    exports: [InboxAddressDomain, InboxSenderDomain, InboxItemDomain]
})
export class SpendingInboxDomainModule {}
