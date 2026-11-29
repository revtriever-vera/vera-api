import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { MockTranscriptionDriver } from '../../../core/llm/drivers/mock-transcription.driver';
import { syntheticVoiceNote } from '../domain/ogg';
import { VOICE_MIME_TYPE } from '../domain/whatsapp.types';
import { DevAudio } from '../validation/whatsapp-webhook.schemas';
import { MockMediaStore } from './mock-media.service';
import { MockOutbox, MockSentMessage } from './mock-outbox.service';

const DEFAULT_SECONDS: number = 3;
const SEED_BYTES: number = 16;

@Injectable()
export class WhatsAppDevSandbox {
    public constructor(
        private readonly outbox: MockOutbox,
        private readonly media: MockMediaStore,
        private readonly transcription: MockTranscriptionDriver
    ) {}

    public sent(): readonly MockSentMessage[] {
        return this.outbox.list();
    }

    public voiceNote(audio: DevAudio): string {
        const bytes: Uint8Array =
            audio.oggBase64 === undefined
                ? syntheticVoiceNote(audio.seconds ?? DEFAULT_SECONDS, new Uint8Array(randomBytes(SEED_BYTES)))
                : new Uint8Array(Buffer.from(audio.oggBase64, 'base64'));
        if (audio.transcript !== undefined) {
            this.transcription.answerFor(bytes, audio.transcript);
        }
        return this.media.put(bytes, VOICE_MIME_TYPE);
    }
}
