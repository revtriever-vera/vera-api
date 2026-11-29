import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { NoticeChannelChoiceDomain } from '../domain/notice-channel-choice.domain';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { NoticePauseDomain } from '../domain/notice-pause.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { EXPORT_PAGE, NoticeChannelChoice, NoticeMessageRow, NoticePause, NoticePreference, NoticeRow } from '../domain/notices.types';

export const NOTICES_EXPORT_AREA: string = 'notices';

export interface NoticePreferenceExport {
    readonly userId: string;
    readonly type: string;
    readonly enabled: boolean;
    readonly updatedAt: string;
}

export interface NoticeExport {
    readonly id: string;
    readonly userId: string;
    readonly type: string;
    readonly data: unknown;
    readonly status: string;
    readonly reason: string | null;
    readonly expiresOn: string;
    readonly sentOn: string | null;
    readonly channel: string | null;
    readonly seenAt: string | null;
    readonly createdAt: string;
}

export interface NoticeMessageExport {
    readonly id: string;
    readonly userId: string;
    readonly kind: string;
    readonly localDate: string;
    readonly channel: string;
    readonly format: string | null;
    readonly status: string;
    readonly title: string;
    readonly body: string;
    readonly createdAt: string;
}

export interface NoticePauseExport {
    readonly userId: string;
    readonly pausedUntil: string | null;
    readonly updatedAt: string;
}

export interface NoticeChannelExport {
    readonly userId: string;
    readonly channel: string;
    readonly updatedAt: string;
}

export interface NoticesExport {
    readonly preferences: NoticePreferenceExport[];
    readonly pauses: NoticePauseExport[];
    readonly channels: NoticeChannelExport[];
    readonly notices: NoticeExport[];
    readonly messages: NoticeMessageExport[];
}

async function allPages<T>(page: (offset: number, limit: number) => Promise<T[]>): Promise<T[]> {
    const all: T[] = [];
    let batch: T[] = await page(0, EXPORT_PAGE);
    while (batch.length > 0) {
        all.push(...batch);
        batch = await page(all.length, EXPORT_PAGE);
    }
    return all;
}

function noticeOf(row: NoticeRow): NoticeExport {
    return {
        id: row.id,
        userId: row.userId,
        type: row.type,
        data: row.data,
        status: row.status,
        reason: row.reason,
        expiresOn: row.expiresOn,
        sentOn: row.sentOn,
        channel: row.channel,
        seenAt: row.seenAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString()
    };
}

function pauseOf(row: NoticePause): NoticePauseExport {
    return { userId: row.userId, pausedUntil: row.pausedUntil?.toISOString() ?? null, updatedAt: row.updatedAt.toISOString() };
}

function preferenceOf(row: NoticePreference): NoticePreferenceExport {
    return { userId: row.userId, type: row.type, enabled: row.enabled, updatedAt: row.updatedAt.toISOString() };
}

function channelOf(row: NoticeChannelChoice): NoticeChannelExport {
    return { userId: row.userId, channel: row.channel, updatedAt: row.updatedAt.toISOString() };
}

function messageOf(row: NoticeMessageRow): NoticeMessageExport {
    return {
        id: row.id,
        userId: row.userId,
        kind: row.kind,
        localDate: row.localDate,
        channel: row.channel,
        format: row.format,
        status: row.status,
        title: row.title,
        body: row.body,
        createdAt: row.createdAt.toISOString()
    };
}

@Injectable()
export class NoticesAccountExporter extends AccountDataExporterPort {
    public readonly area: string = NOTICES_EXPORT_AREA;

    public constructor(
        private readonly preferences: NoticePreferenceDomain,
        private readonly items: NoticeItemDomain,
        private readonly messages: NoticeMessageDomain,
        private readonly pauses: NoticePauseDomain,
        private readonly channels: NoticeChannelChoiceDomain
    ) {
        super();
    }

    public async exportAll(_companyId: string): Promise<NoticesExport> {
        const preferences: NoticePreference[] = await allPages(async (offset: number, limit: number) =>
            this.preferences.listAll(offset, limit)
        );
        const pauses: NoticePause[] = await allPages(async (offset: number, limit: number) => this.pauses.listAll(offset, limit));
        const channels: NoticeChannelChoice[] = await allPages(async (offset: number, limit: number) =>
            this.channels.listAll(offset, limit)
        );
        return {
            preferences: preferences.map(preferenceOf),
            pauses: pauses.map(pauseOf),
            channels: channels.map(channelOf),
            ...(await this.deliveries())
        };
    }

    private async deliveries(): Promise<Pick<NoticesExport, 'notices' | 'messages'>> {
        const notices: NoticeRow[] = await allPages(async (offset: number, limit: number) => this.items.listAll(offset, limit));
        const messages: NoticeMessageRow[] = await allPages(async (offset: number, limit: number) => this.messages.listAll(offset, limit));
        return { notices: notices.map(noticeOf), messages: messages.map(messageOf) };
    }
}
