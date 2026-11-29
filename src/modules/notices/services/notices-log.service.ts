import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';

const LOG_IDENTIFIER: string = 'notices';
const CENTER_IDENTIFIER: string = 'notices-center';

@Injectable()
export class NoticesLogService {
    public constructor(private readonly logService: LogService) {}

    public sent(type: string, noticeId: string): void {
        this.logService.info({ message: 'notice enqueued', identifier: LOG_IDENTIFIER, meta: { type, noticeId } });
    }

    public released(type: string, noticeId: string, error: unknown): void {
        this.logService.warn({ message: 'notice enqueue failed', identifier: LOG_IDENTIFIER, meta: { type, noticeId }, error });
    }

    public unsubscribed(type: string): void {
        this.logService.info({ message: 'notice unsubscribed', identifier: LOG_IDENTIFIER, meta: { type } });
    }

    public raised(type: string, raised: number, skipped: number): void {
        this.logService.info({ message: 'center notice raised', identifier: CENTER_IDENTIFIER, meta: { type, raised, skipped } });
    }

    public settled(userId: string, outcome: Readonly<Record<string, number>>): void {
        this.logService.info({ message: 'center delivery settled', identifier: CENTER_IDENTIFIER, meta: { userId, ...outcome } });
    }

    public delivered(userId: string, messageId: string, channel: string, lines: number): void {
        this.logService.info({
            message: 'center message delivered',
            identifier: CENTER_IDENTIFIER,
            meta: { userId, messageId, channel, lines }
        });
    }

    public deferred(userId: string, date: string, reason: string): void {
        this.logService.info({ message: 'center delivery deferred', identifier: CENTER_IDENTIFIER, meta: { userId, date, reason } });
    }

    public abandoned(userId: string, date: string, error: unknown): void {
        this.logService.error({ message: 'center delivery abandoned', identifier: CENTER_IDENTIFIER, meta: { userId, date }, error });
    }

    public groupChanged(userId: string, group: string, enabled: boolean): void {
        this.logService.info({ message: 'notice group changed', identifier: LOG_IDENTIFIER, meta: { userId, group, enabled } });
    }

    public paused(userId: string, until: Date): void {
        this.logService.info({ message: 'notices paused', identifier: LOG_IDENTIFIER, meta: { userId, pausedUntil: until.toISOString() } });
    }

    public resumed(userId: string): void {
        this.logService.info({ message: 'notices resumed', identifier: LOG_IDENTIFIER, meta: { userId } });
    }

    public heldByPause(userId: string, held: number): void {
        this.logService.info({ message: 'center delivery held by pause', identifier: CENTER_IDENTIFIER, meta: { userId, held } });
    }

    public whatsappFallback(userId: string, messageId: string, reason: string): void {
        this.logService.info({
            message: 'center whatsapp fell back to email',
            identifier: CENTER_IDENTIFIER,
            meta: { userId, messageId, reason }
        });
    }

    public whatsappFailed(userId: string, messageId: string): void {
        this.logService.warn({
            message: 'center whatsapp failed, sent by email',
            identifier: CENTER_IDENTIFIER,
            meta: { userId, messageId }
        });
    }

    public buttonTapped(userId: string, messageId: string, action: string, group: string | null): void {
        this.logService.info({
            message: 'center whatsapp button tapped',
            identifier: CENTER_IDENTIFIER,
            meta: { userId, messageId, action, group }
        });
    }

    public channelChosen(userId: string, channel: string): void {
        this.logService.info({ message: 'notice channel chosen', identifier: LOG_IDENTIFIER, meta: { userId, channel } });
    }
}
