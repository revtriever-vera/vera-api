import { Injectable } from '@nestjs/common';
import { AccountDataExporterPort } from '../../identity/services/account-data-exporter.port';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeMessageDomain } from '../domain/notice-message.domain';
import { NoticePreferenceDomain } from '../domain/notice-preference.domain';
import { EXPORT_PAGE, NoticeMessageRow, NoticePreference, NoticeRow } from '../domain/notices.types';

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
    readonly status: string;
    readonly title: string;
    readonly body: string;
    readonly createdAt: string;
}

export interface NoticesExport {
    readonly preferences: NoticePreferenceExport[];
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

function messageOf(row: NoticeMessageRow): NoticeMessageExport {
    return {
        id: row.id,
        userId: row.userId,
        kind: row.kind,
        localDate: row.localDate,
        channel: row.channel,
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
        private readonly messages: NoticeMessageDomain
    ) {
        super();
    }

    public async exportAll(_companyId: string): Promise<NoticesExport> {
        const preferences: NoticePreference[] = await allPages(async (offset: number, limit: number) =>
            this.preferences.listAll(offset, limit)
        );
        const notices: NoticeRow[] = await allPages(async (offset: number, limit: number) => this.items.listAll(offset, limit));
        const messages: NoticeMessageRow[] = await allPages(async (offset: number, limit: number) => this.messages.listAll(offset, limit));
        return {
            preferences: preferences.map((row: NoticePreference): NoticePreferenceExport => ({
                userId: row.userId,
                type: row.type,
                enabled: row.enabled,
                updatedAt: row.updatedAt.toISOString()
            })),
            notices: notices.map(noticeOf),
            messages: messages.map(messageOf)
        };
    }
}
