import { LlmTranscriptionRequest, LlmTranscriptionResponse, TranscriptionAvailability } from './llm.types';

export abstract class LlmTranscriptionPort {
    public abstract transcribe(request: LlmTranscriptionRequest): Promise<LlmTranscriptionResponse>;
    /** `unsupported` when this installation's driver does not transcribe; `unavailable` when it could but is not set up. */
    public abstract availability(): Promise<TranscriptionAvailability>;
}
