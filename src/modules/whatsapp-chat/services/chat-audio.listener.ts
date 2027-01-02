import { Injectable } from '@nestjs/common';
import { LlmTranscriptionUnavailableError } from '../../../core/llm/llm.errors';
import { LlmTranscriptionPort } from '../../../core/llm/llm-transcription.port';
import { LlmAudioMediaType, LlmTranscriptionResponse } from '../../../core/llm/llm.types';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { AppError } from '../../../shared/errors/app.error';
import { AiConsentService } from '../../ai-assistant/services/ai-consent.service';
import type { WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import { AudioDownload, WhatsAppAudioService } from '../../whatsapp/services/whatsapp-audio.service';
import { InboundAudio, WhatsAppConversationReader } from '../../whatsapp/services/whatsapp-conversation-reader.service';
import { WhatsAppInboundRecorder } from '../../whatsapp/services/whatsapp-inbound-recorder.service';
import type { ResolvedSender } from '../../whatsapp-link/services/link-resolver.service';
import { audioTextsFor, chatTextsFor, modelFailureText, noConsentText, tooLongText } from '../domain/fixed-replies';
import { CHAT_ROUTES, ChatRouteName } from '../domain/whatsapp-chat.types';
import { TranscriptionRequestedPayload } from '../validation/whatsapp-chat-jobs.schemas';
import { ChatTelemetry } from './chat-telemetry.service';
import { AudioOutcome } from './whatsapp-chat-log.service';

export type Heard =
    | { readonly state: 'gone' }
    | { readonly state: 'heard'; readonly peer: string; readonly text: string; readonly at: Date }
    | { readonly state: 'reply'; readonly peer: string; readonly route: ChatRouteName; readonly text: string }
    | { readonly state: 'paused'; readonly peer: string; readonly resetsAt: string | null };

type Listening = {
    readonly sender: ResolvedSender;
    readonly audio: InboundAudio;
    readonly durationSeconds: number | null;
};

const GONE: Heard = { state: 'gone' };
const AUDIO_MEDIA_TYPE: LlmAudioMediaType = 'audio/ogg';

@Injectable()
export class ChatAudioListener {
    public constructor(
        private readonly reader: WhatsAppConversationReader,
        private readonly audios: WhatsAppAudioService,
        private readonly transcription: LlmTranscriptionPort,
        private readonly recorder: WhatsAppInboundRecorder,
        private readonly telemetry: ChatTelemetry,
        private readonly consent: AiConsentService
    ) {}

    public async hear(sender: ResolvedSender, request: TranscriptionRequestedPayload, channel: WhatsAppChannel): Promise<Heard> {
        const audio: InboundAudio | null = await this.reader.audio(request.wamid);
        if (audio === null) {
            return GONE;
        }
        if (!(await this.consent.isGranted())) {
            return this.noConsent({ sender, audio, durationSeconds: null });
        }
        if (audio.text !== null) {
            this.observe({ sender, audio, durationSeconds: null }, 'reused', null);
            return { state: 'heard', peer: audio.peer, text: audio.text, at: audio.at };
        }
        const download: AudioDownload = await this.audios.download(channel, request.mediaId);
        if (download.state !== 'ready') {
            return this.refused({ sender, audio, durationSeconds: null }, download.state);
        }
        return this.transcribe({ sender, audio, durationSeconds: download.durationSeconds }, download.bytes);
    }

    private async noConsent(listening: Listening): Promise<Heard> {
        const text: string = noConsentText(listening.sender.locale, (await this.consent.policy()).unified);
        return this.reply(listening, CHAT_ROUTES.noConsent, text);
    }

    private refused(listening: Listening, state: Exclude<AudioDownload['state'], 'ready'>): Heard {
        const locale: ResolvedSender['locale'] = listening.sender.locale;
        if (state === 'too_long') {
            this.observe(listening, 'too_long', null);
            return this.reply(listening, CHAT_ROUTES.audioTooLong, tooLongText(locale, this.audios.maxSeconds()));
        }
        if (state === 'failed') {
            this.observe(listening, 'download_failed', null);
            return this.reply(listening, CHAT_ROUTES.audioUnavailable, chatTextsFor(locale).unavailable);
        }
        this.observe(listening, 'unreadable', null);
        return this.reply(listening, CHAT_ROUTES.audioUnclear, audioTextsFor(locale).unclear);
    }

    private async transcribe(listening: Listening, bytes: Uint8Array): Promise<Heard> {
        if (!(await this.consent.isGranted())) {
            return this.noConsent(listening);
        }
        const response: LlmTranscriptionResponse | Heard = await this.transcribed(listening, bytes);
        if ('state' in response) {
            return response;
        }
        const text: string = response.text.trim();
        if (text.length === 0) {
            this.observe(listening, 'empty', response.costMicros);
            return this.reply(listening, CHAT_ROUTES.audioUnclear, audioTextsFor(listening.sender.locale).unclear);
        }
        await this.recorder.transcribed(listening.sender.companyId, listening.audio.wamid, text);
        this.observe({ ...listening, durationSeconds: response.durationSeconds }, 'transcribed', response.costMicros);
        return { state: 'heard', peer: listening.audio.peer, text, at: listening.audio.at };
    }

    private async transcribed(listening: Listening, bytes: Uint8Array): Promise<LlmTranscriptionResponse | Heard> {
        try {
            return await this.transcription.transcribe({
                feature: 'whatsapp',
                audio: bytes,
                mediaType: AUDIO_MEDIA_TYPE,
                ...(listening.durationSeconds === null ? {} : { durationSeconds: listening.durationSeconds }),
                referenceId: listening.audio.wamid
            });
        } catch (error: unknown) {
            return this.failed(listening, error);
        }
    }

    private failed(listening: Listening, error: unknown): Heard {
        const locale: ResolvedSender['locale'] = listening.sender.locale;
        if (error instanceof CapReachedError) {
            this.observe(listening, 'paused', null);
            const resetsAt: unknown = error.meta?.['resetsAt'];
            return { state: 'paused', peer: listening.audio.peer, resetsAt: typeof resetsAt === 'string' ? resetsAt : null };
        }
        if (error instanceof LlmTranscriptionUnavailableError && error.meta?.['reason'] === 'driver') {
            this.observe(listening, 'untranscribable', null);
            return this.reply(listening, CHAT_ROUTES.audioUntranscribable, audioTextsFor(locale).untranscribable);
        }
        if (!(error instanceof AppError)) {
            throw error;
        }
        this.observe(listening, 'unavailable', null);
        return this.reply(listening, CHAT_ROUTES.audioUnavailable, modelFailureText(locale, error));
    }

    private reply(listening: Listening, route: ChatRouteName, text: string): Heard {
        return { state: 'reply', peer: listening.audio.peer, route, text };
    }

    private observe(listening: Listening, outcome: AudioOutcome, costMicros: number | null): void {
        this.telemetry.audio({ outcome, durationSeconds: listening.durationSeconds, costMicros, linkId: listening.sender.linkId });
    }
}
