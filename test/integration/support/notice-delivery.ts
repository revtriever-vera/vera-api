import { INestApplication } from '@nestjs/common';
import { noticesConfig, NoticesSettings } from '../../../src/modules/notices/config/notices.config';

export interface NoticeStateRow {
    readonly type: string;
    readonly key: string;
    readonly status: string;
    readonly reason: string | null;
    readonly userId: string;
    readonly data: Record<string, string>;
    readonly expiresOn: string;
}

export async function withNoticeDelivery<T>(app: INestApplication, fn: () => Promise<T>): Promise<T> {
    const config: NoticesSettings = app.get<NoticesSettings>(noticesConfig.KEY, { strict: false });
    const original: NoticesSettings['center'] = config.center;
    Reflect.set(config, 'center', { ...original, enabled: true });
    try {
        return await fn();
    } finally {
        Reflect.set(config, 'center', original);
    }
}

export const NOTICE_STATES_SQL: string = `SELECT "type", "key", "status", "reason", "userId", "data", "expiresOn"
     FROM "Notices" WHERE "companyId" = $1 ORDER BY "priority", "type", "userId"`;
