import { Module } from '@nestjs/common';
import { NoticesRepositoryModule } from '../repositories/notices-repository.module';
import { NoticeChannelChoiceDomain } from './notice-channel-choice.domain';
import { NoticeItemDomain } from './notice-item.domain';
import { NoticeMessageDomain } from './notice-message.domain';
import { NoticePauseDomain } from './notice-pause.domain';
import { NoticePreferenceDomain } from './notice-preference.domain';
import { NoticeSendDomain } from './notice-send.domain';

@Module({
    imports: [NoticesRepositoryModule],
    providers: [
        NoticePreferenceDomain,
        NoticeSendDomain,
        NoticeItemDomain,
        NoticeMessageDomain,
        NoticePauseDomain,
        NoticeChannelChoiceDomain
    ],
    exports: [NoticePreferenceDomain, NoticeSendDomain, NoticeItemDomain, NoticeMessageDomain, NoticePauseDomain, NoticeChannelChoiceDomain]
})
export class NoticesDomainModule {}
