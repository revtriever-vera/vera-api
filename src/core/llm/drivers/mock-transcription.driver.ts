import { Injectable } from '@nestjs/common';
import { HashUtil } from '../../../shared/utils/hash.util';
import { TranscriptionDriver, TranscriptionDriverCall, TranscriptionDriverResult } from './transcription-driver';

@Injectable()
export class MockTranscriptionDriver extends TranscriptionDriver {
    private readonly byAudio: Map<string, string> = new Map<string, string>();
    private readonly queued: string[] = [];
    private readonly failures: Error[] = [];

    public answerFor(audio: Uint8Array, text: string): void {
        this.byAudio.set(HashUtil.sha256(audio), text);
    }

    public enqueue(text: string): void {
        this.queued.push(text);
    }

    public enqueueFailure(error: Error): void {
        this.failures.push(error);
    }

    public transcribe(call: TranscriptionDriverCall): Promise<TranscriptionDriverResult> {
        const failure: Error | undefined = this.failures.shift();
        if (failure !== undefined) {
            return Promise.reject(failure);
        }
        const text: string = this.byAudio.get(HashUtil.sha256(call.audio)) ?? this.queued.shift() ?? '';
        return Promise.resolve({ text, durationSeconds: null, servedModelId: null, providerCostUsd: null, attempts: 1, latencyMs: 0 });
    }
}
