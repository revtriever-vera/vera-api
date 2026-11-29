import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { PlanGateService } from '../../plans/services/plan-gate.service';
import { LinkContactService } from '../../whatsapp-link/services/link-contact.service';
import { noticesConfig } from '../config/notices.config';
import { NoticeChannelChoiceDomain } from '../domain/notice-channel-choice.domain';
import { NoticeChannelUnavailableError } from '../domain/notices.errors';
import { NOTICE_CHANNELS, NoticeChannel, NoticeChannelView } from '../domain/notices.types';

const PREMIUM_STATES: ReadonlySet<string> = new Set<string>(['available', 'paused']);

@Injectable()
export class NoticeChannelService {
    public constructor(
        private readonly choices: NoticeChannelChoiceDomain,
        private readonly gate: PlanGateService,
        private readonly links: LinkContactService,
        @Inject(noticesConfig.KEY) private readonly config: ConfigType<typeof noticesConfig>
    ) {}

    public async viewOf(userId: string): Promise<NoticeChannelView> {
        const options: NoticeChannel[] = await this.optionsOf(userId);
        return { current: await this.currentOf(userId, options), options };
    }

    public async channelFor(userId: string): Promise<NoticeChannel> {
        return (await this.viewOf(userId)).current;
    }

    public async choose(userId: string, channel: NoticeChannel): Promise<NoticeChannelView> {
        const options: NoticeChannel[] = await this.optionsOf(userId);
        if (!options.includes(channel)) {
            throw new NoticeChannelUnavailableError(channel);
        }
        await this.choices.choose(userId, channel);
        return { current: channel, options };
    }

    private async optionsOf(userId: string): Promise<NoticeChannel[]> {
        return (await this.reachesWhatsApp(userId)) ? [NOTICE_CHANNELS.whatsapp, NOTICE_CHANNELS.email] : [NOTICE_CHANNELS.email];
    }

    private async reachesWhatsApp(userId: string): Promise<boolean> {
        if (!this.config.whatsapp.enabled || !PREMIUM_STATES.has(await this.gate.stateOf('whatsapp'))) {
            return false;
        }
        return (await this.links.liveLinkIdOfUser(userId)) !== null;
    }

    private async currentOf(userId: string, options: readonly NoticeChannel[]): Promise<NoticeChannel> {
        if (!options.includes(NOTICE_CHANNELS.whatsapp)) {
            return NOTICE_CHANNELS.email;
        }
        return (await this.choices.choiceOf(userId)) ?? NOTICE_CHANNELS.whatsapp;
    }
}
