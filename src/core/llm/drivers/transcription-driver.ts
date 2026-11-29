import { LlmTaskSpec } from '../catalog/llm-task.types';
import { LlmAudioMediaType, LlmCredentials } from '../llm.types';

export interface TranscriptionDriverCall {
    readonly credentials: LlmCredentials;
    readonly audio: Uint8Array;
    readonly mediaType: LlmAudioMediaType;
    readonly spec: LlmTaskSpec;
}

export interface TranscriptionDriverResult {
    readonly text: string;
    readonly durationSeconds: number | null;
    readonly servedModelId: string | null;
    readonly providerCostUsd: number | null;
    readonly attempts: number;
    readonly latencyMs: number;
}

export abstract class TranscriptionDriver {
    public abstract transcribe(call: TranscriptionDriverCall): Promise<TranscriptionDriverResult>;
}
