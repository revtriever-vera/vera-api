import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { LlmTranscriptionPort } from '../../../core/llm/llm-transcription.port';
import { TranscriptionAvailability } from '../../../core/llm/llm.types';
import { whatsappConfig } from '../config/whatsapp.config';
import { isRetryable } from '../domain/graph-error.mapper';
import { oggDurationSeconds } from '../domain/ogg';
import { AudioAvailability, AudioDownload, MediaDownload, WhatsAppChannel } from '../domain/whatsapp.types';
import { WhatsAppCloudPort, WhatsAppGraphError } from '../ports/whatsapp-cloud.port';

export type { AudioAvailability, AudioDownload } from '../domain/whatsapp.types';

const AVAILABILITY_OF: Readonly<Record<TranscriptionAvailability, AudioAvailability>> = {
    available: 'on',
    unsupported: 'untranscribable',
    unavailable: 'unavailable'
};

@Injectable()
export class WhatsAppAudioService {
    public constructor(
        @Inject(whatsappConfig.KEY) private readonly config: ConfigType<typeof whatsappConfig>,
        private readonly transcription: LlmTranscriptionPort,
        private readonly cloud: WhatsAppCloudPort
    ) {}

    public maxSeconds(): number {
        return this.config.WHATSAPP_AUDIO_MAX_SECONDS;
    }

    public async availability(): Promise<AudioAvailability> {
        if (!this.config.WHATSAPP_AUDIO_ENABLED) {
            return 'off';
        }
        return AVAILABILITY_OF[await this.transcription.availability()];
    }

    public async invited(): Promise<boolean> {
        return (await this.availability()) === 'on';
    }

    public async download(channel: WhatsAppChannel, mediaId: string): Promise<AudioDownload> {
        const media: MediaDownload | null = await this.fetched(channel, mediaId);
        if (media === null) {
            return { state: 'failed' };
        }
        if (media.state === 'too_large') {
            return { state: 'too_long' };
        }
        const seconds: number | null = oggDurationSeconds(media.bytes);
        if (seconds === null) {
            return { state: 'unreadable' };
        }
        return seconds > this.config.WHATSAPP_AUDIO_MAX_SECONDS
            ? { state: 'too_long' }
            : { state: 'ready', bytes: media.bytes, durationSeconds: seconds };
    }

    private async fetched(channel: WhatsAppChannel, mediaId: string): Promise<MediaDownload | null> {
        try {
            return await this.cloud.downloadMedia(channel, mediaId, this.config.WHATSAPP_AUDIO_MAX_BYTES);
        } catch (error: unknown) {
            if (error instanceof WhatsAppGraphError && !isRetryable(error)) {
                return null;
            }
            throw error;
        }
    }
}
