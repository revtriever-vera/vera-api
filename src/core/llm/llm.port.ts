import { LlmGenerationRequest, LlmGenerationResponse, LlmTextListener } from './llm.types';

export abstract class LlmPort {
    /** `onText` receives the whole text written so far, while it streams; a driver that cannot stream never calls it. */
    public abstract generate(request: LlmGenerationRequest, onText?: LlmTextListener): Promise<LlmGenerationResponse>;
}
