import { LlmTranscriptionRequest, LlmTranscriptionResponse } from './llm.types';

export abstract class LlmTranscriptionPort {
    public abstract transcribe(request: LlmTranscriptionRequest): Promise<LlmTranscriptionResponse>;
}
