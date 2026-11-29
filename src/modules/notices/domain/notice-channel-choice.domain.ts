import { Injectable } from '@nestjs/common';
import { NoticeChannelChoicesRepository } from '../repositories/notice-channel-choices.repository';
import { channelOrEmail, NoticeChannel, NoticeChannelChoice } from './notices.types';

@Injectable()
export class NoticeChannelChoiceDomain {
    public constructor(private readonly choices: NoticeChannelChoicesRepository) {}

    public async choose(userId: string, channel: NoticeChannel): Promise<void> {
        await this.choices.choose(userId, channel);
    }

    public async choiceOf(userId: string): Promise<NoticeChannel | null> {
        const row: NoticeChannelChoice | null = await this.choices.ofUser(userId);
        return row === null ? null : channelOrEmail(row.channel);
    }

    public async listAll(offset: number, limit: number): Promise<NoticeChannelChoice[]> {
        return this.choices.listAll(offset, limit);
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.choices.removeOfUser(userId);
    }
}
