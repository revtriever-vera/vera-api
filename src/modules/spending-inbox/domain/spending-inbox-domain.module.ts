import { Module } from '@nestjs/common';
import { SpendingInboxRepositoryModule } from '../repositories/spending-inbox-repository.module';
import { InboxAddressDomain } from './inbox-address.domain';
import { InboxAttachmentDomain } from './inbox-attachment.domain';
import { InboxItemDomain } from './inbox-item.domain';
import { InboxSenderDomain } from './inbox-sender.domain';
import { InboxSettingsDomain } from './inbox-settings.domain';

@Module({
    imports: [SpendingInboxRepositoryModule],
    providers: [InboxAddressDomain, InboxSenderDomain, InboxItemDomain, InboxAttachmentDomain, InboxSettingsDomain],
    exports: [InboxAddressDomain, InboxSenderDomain, InboxItemDomain, InboxSettingsDomain]
})
export class SpendingInboxDomainModule {}
