import { Injectable } from '@nestjs/common';
import { LogService } from '../../../core/observability/log.service';
import { ChatRouteName } from '../domain/whatsapp-chat.types';

const LOG_IDENTIFIER: string = 'whatsapp-chat';

export type AudioOutcome =
    'transcribed' | 'reused' | 'empty' | 'unreadable' | 'too_long' | 'download_failed' | 'paused' | 'untranscribable' | 'unavailable';

export type AudioHeardLog = {
    readonly outcome: AudioOutcome;
    readonly durationSeconds: number | null;
    readonly costMicros: number | null;
    readonly linkId: string;
};

@Injectable()
export class WhatsAppChatLogService {
    public constructor(private readonly logService: LogService) {}

    public routed(route: ChatRouteName, latencyMs: number, linkId: string | null): void {
        this.logService.info({
            message: 'whatsapp chat routed',
            identifier: LOG_IDENTIFIER,
            meta: { route, latencyMs, linkId }
        });
    }

    public audio(entry: AudioHeardLog): void {
        this.logService.info({ message: 'whatsapp chat audio heard', identifier: LOG_IDENTIFIER, meta: { ...entry } });
    }

    public turnFailed(code: string, linkId: string): void {
        this.logService.warn({ message: 'whatsapp chat turn failed', identifier: LOG_IDENTIFIER, meta: { code, linkId } });
    }

    public actionFailed(kind: string, linkId: string): void {
        this.logService.warn({ message: 'whatsapp chat action failed', identifier: LOG_IDENTIFIER, meta: { kind, linkId } });
    }
}
