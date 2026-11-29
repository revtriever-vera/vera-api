import { Injectable } from '@nestjs/common';
import { NoticePauseDomain } from '../domain/notice-pause.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { NoticeClock } from './notice-clock.service';

@Injectable()
export class NoticeAudienceService {
    public constructor(
        private readonly preferences: NoticePreferenceDomain,
        private readonly pauses: NoticePauseDomain,
        private readonly clock: NoticeClock
    ) {}

    public async optedOutUserIds(type: string): Promise<Set<string>> {
        return this.preferences.disabledUserIds(type);
    }

    public async excludedUserIds(type: string): Promise<Set<string>> {
        const optedOut: Set<string> = await this.optedOutUserIds(type);
        return new Set([...optedOut, ...(await this.pausedUserIds())]);
    }

    public async pausedUserIds(): Promise<Set<string>> {
        return this.pauses.pausedUserIds(this.clock.now());
    }

    public async isPaused(userId: string): Promise<boolean> {
        return this.pauses.isPaused(userId, this.clock.now());
    }

    public async pausedUntilOf(userId: string): Promise<Date | null> {
        return this.pauses.pausedUntilOf(userId, this.clock.now());
    }

    public async pause(userId: string): Promise<Date> {
        return this.pauses.pause(userId, this.clock.now());
    }

    public async resume(userId: string): Promise<void> {
        await this.pauses.resume(userId, this.clock.now());
    }
}
