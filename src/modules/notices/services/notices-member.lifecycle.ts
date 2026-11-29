import { Injectable } from '@nestjs/common';
import { MemberDeparturePort } from '../../identity/services/member-departure.port';
import { NoticeChannelChoiceDomain } from '../domain/notice-channel-choice.domain';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { NoticePauseDomain } from '../domain/notice-pause.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { NoticeSendDomain } from '../domain/notice-send.domain';

@Injectable()
export class NoticesMemberLifecycle extends MemberDeparturePort {
    public readonly area: string = 'notices';

    public constructor(
        private readonly preferences: NoticePreferenceDomain,
        private readonly sends: NoticeSendDomain,
        private readonly items: NoticeItemDomain,
        private readonly messages: NoticeMessageDomain,
        private readonly pauses: NoticePauseDomain,
        private readonly channels: NoticeChannelChoiceDomain
    ) {
        super();
    }

    public async onMemberRemoved(userId: string): Promise<void> {
        await this.preferences.removeOfUser(userId);
        await this.sends.removeOfUser(userId);
        await this.items.removeOfUser(userId);
        await this.messages.removeOfUser(userId);
        await this.pauses.removeOfUser(userId);
        await this.channels.removeOfUser(userId);
    }
}
