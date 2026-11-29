import { Injectable } from '@nestjs/common';
import { createGateway, transcribe } from 'ai';
import { LogService } from '../../observability/log.service';
import { LlmProviderUnavailableError } from '../llm.errors';
import { callSignalOf } from './call-signal';
import { fieldValueOf, ProviderCallError, providerCallErrorOf } from './provider-failures';
import { TranscriptionDriver, TranscriptionDriverCall, TranscriptionDriverResult } from './transcription-driver';

const BASE_DELAY_MS: number = 500;
const LOG_IDENTIFIER: string = 'llm-gateway-transcription';

type TranscribeResult = Awaited<ReturnType<typeof transcribe>>;

@Injectable()
export class GatewayTranscriptionDriver extends TranscriptionDriver {
    public constructor(private readonly logService: LogService) {
        super();
    }

    public async transcribe(call: TranscriptionDriverCall): Promise<TranscriptionDriverResult> {
        const attempts: number = call.spec.maxRetries + 1;
        let lastError: ProviderCallError = new ProviderCallError(null, 'no detail', false);
        for (let attempt: number = 1; attempt <= attempts; attempt += 1) {
            const outcome: TranscriptionDriverResult | ProviderCallError = await this.attemptOnce(call, attempt);
            if (!(outcome instanceof ProviderCallError)) {
                return outcome;
            }
            lastError = outcome;
            this.warnAttempt(call, lastError, attempt);
            if (!lastError.retryable || attempt === attempts) {
                throw this.givenUp(call, lastError, attempt);
            }
            await this.delay(BASE_DELAY_MS * 2 ** (attempt - 1));
        }
        throw this.givenUp(call, lastError, attempts);
    }

    private async attemptOnce(call: TranscriptionDriverCall, attempt: number): Promise<TranscriptionDriverResult | ProviderCallError> {
        const startedAt: number = performance.now();
        const signal: AbortSignal = callSignalOf(call.spec.timeoutMs);
        try {
            const result: TranscribeResult = await transcribe({
                model: createGateway({ apiKey: call.credentials.apiKey }).transcriptionModel(call.credentials.modelId),
                audio: call.audio,
                maxRetries: 0,
                abortSignal: signal
            });
            return this.resultOf(result, attempt, Math.round(performance.now() - startedAt));
        } catch (error: unknown) {
            return providerCallErrorOf(error, signal.aborted);
        }
    }

    private resultOf(result: TranscribeResult, attempts: number, latencyMs: number): TranscriptionDriverResult {
        return {
            text: result.text.trim(),
            durationSeconds: result.durationInSeconds ?? null,
            servedModelId: result.responses.at(-1)?.modelId ?? null,
            providerCostUsd: this.providerCostUsdOf(result),
            attempts,
            latencyMs
        };
    }

    private providerCostUsdOf(result: TranscribeResult): number | null {
        const cost: unknown = fieldValueOf(result.providerMetadata, ['gateway', 'cost']);
        const parsed: number = typeof cost === 'string' || typeof cost === 'number' ? Number(cost) : Number.NaN;
        return Number.isFinite(parsed) ? parsed : null;
    }

    private warnAttempt(call: TranscriptionDriverCall, error: ProviderCallError, attempt: number): void {
        this.logService.warn({
            message: 'transcription call failed',
            identifier: LOG_IDENTIFIER,
            meta: {
                task: call.spec.task,
                modelId: call.credentials.modelId,
                attempt,
                maxAttempts: call.spec.maxRetries + 1,
                retryable: error.retryable,
                status: error.status,
                reason: error.logReason
            }
        });
    }

    private givenUp(call: TranscriptionDriverCall, error: ProviderCallError, attempts: number): LlmProviderUnavailableError {
        this.logService.error({
            message: 'transcription provider did not answer: transcription abandoned',
            identifier: LOG_IDENTIFIER,
            meta: { task: call.spec.task, modelId: call.credentials.modelId, status: error.status, attempts }
        });
        return new LlmProviderUnavailableError(error.logReason, attempts, error);
    }

    private async delay(ms: number): Promise<void> {
        return new Promise<void>((resolve: () => void) => {
            setTimeout(resolve, ms);
        });
    }
}
