import { Injectable } from '@nestjs/common';
import { NoticePausesRepository } from '../repositories/notice-pauses.repository';
import { NOTICE_PAUSE_DAYS, NoticePause } from './notices.types';

const DAY_MS: number = 86_400_000;

@Injectable()
export class NoticePauseDomain {
    public constructor(private readonly pauses: NoticePausesRepository) {}

    public async pause(userId: string, now: Date): Promise<Date> {
        const until: Date = new Date(now.getTime() + NOTICE_PAUSE_DAYS * DAY_MS);
        await this.pauses.setUntil(userId, until, now);
        return until;
    }

    public async resume(userId: string, now: Date): Promise<void> {
        await this.pauses.setUntil(userId, null, now);
    }

    public async pausedUntilOf(userId: string, now: Date): Promise<Date | null> {
        return (await this.pauses.activeOfUser(userId, now))?.pausedUntil ?? null;
    }

    public async isPaused(userId: string, now: Date): Promise<boolean> {
        return (await this.pausedUntilOf(userId, now)) !== null;
    }

    public async pausedUserIds(now: Date): Promise<Set<string>> {
        return new Set((await this.pauses.active(now)).map((row: NoticePause): string => row.userId));
    }

    public async listAll(offset: number, limit: number): Promise<NoticePause[]> {
        return this.pauses.listAll(offset, limit);
    }

    public async removeOfUser(userId: string): Promise<number> {
        return this.pauses.removeOfUser(userId);
    }
}
