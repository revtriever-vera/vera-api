import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { HashUtil } from '../../../shared/utils/hash.util';
import { IdUtil } from '../../../shared/utils/id.util';
import { CapReachedError } from '../../usage/usage.errors';
import { LlmTaskSpec } from '../catalog/llm-task.types';
import { llmConfig } from '../config/llm.config';
import { LlmProviderDisabledError, LlmTranscriptionUnavailableError } from '../llm.errors';
import { LlmTranscriptionPort } from '../llm-transcription.port';
import {
    EMPTY_USAGE,
    LLM_TASKS,
    LlmCredentials,
    LlmDriverName,
    LlmOutcome,
    LlmTranscriptionRequest,
    LlmTranscriptionResponse,
    TranscriptionAvailability
} from '../llm.types';
import { LlmCredentialsPort } from '../ports/llm-credentials.port';
import { LlmLedgerEntry, LlmLedgerService } from '../services/llm-ledger.service';
import { LlmPricingService } from '../services/llm-pricing.service';
import { LlmTaskRegistryService } from '../services/llm-task-registry.service';
import { GatewayTranscriptionDriver } from './gateway-transcription.driver';
import { MockTranscriptionDriver } from './mock-transcription.driver';
import { TranscriptionDriver, TranscriptionDriverResult } from './transcription-driver';

export const TRANSCRIPTION_ESTIMATE_SECONDS: number = 120;
const MS_PER_SECOND: number = 1_000;

interface Route {
    readonly driver: Extract<LlmDriverName, 'gateway' | 'mock'>;
    readonly credentials: LlmCredentials;
}

interface Call {
    readonly callId: string;
    readonly request: LlmTranscriptionRequest;
    readonly spec: LlmTaskSpec;
    readonly route: Route;
    readonly requestHash: string;
    readonly estimateMicros: number;
}

@Injectable()
export class MeteredTranscriptionDriver extends LlmTranscriptionPort {
    public constructor(
        @Inject(llmConfig.KEY) private readonly config: ConfigType<typeof llmConfig>,
        private readonly registry: LlmTaskRegistryService,
        private readonly credentials: LlmCredentialsPort,
        private readonly pricing: LlmPricingService,
        private readonly ledger: LlmLedgerService,
        private readonly gateway: GatewayTranscriptionDriver,
        private readonly mock: MockTranscriptionDriver
    ) {
        super();
    }

    public async transcribe(request: LlmTranscriptionRequest): Promise<LlmTranscriptionResponse> {
        const spec: LlmTaskSpec = this.registry.resolve(LLM_TASKS.audioTranscribe);
        const route: Route = await this.routeOf();
        const call: Call = await this.prepare(request, spec, route);
        await this.assertRoom(call);
        const result: TranscriptionDriverResult = await this.run(call);
        return this.finish(call, result);
    }

    public async availability(): Promise<TranscriptionAvailability> {
        try {
            await this.routeOf();
            return 'available';
        } catch (error: unknown) {
            if (error instanceof LlmTranscriptionUnavailableError) {
                return error.meta?.['reason'] === 'unpriced' ? 'unavailable' : 'unsupported';
            }
            if (error instanceof LlmProviderDisabledError) {
                return 'unavailable';
            }
            throw error;
        }
    }

    private async routeOf(): Promise<Route> {
        if (this.config.LLM_DRIVER === 'mock') {
            return { driver: 'mock', credentials: { driver: 'gateway', apiKey: '', modelId: this.config.LLM_TRANSCRIPTION_MODEL } };
        }
        if (this.config.LLM_DRIVER === 'claude-code') {
            throw new LlmTranscriptionUnavailableError('claude_code');
        }
        const credentials: LlmCredentials | null = await this.credentials.resolve();
        if (credentials === null) {
            throw new LlmProviderDisabledError();
        }
        if (credentials.driver !== 'gateway') {
            throw new LlmTranscriptionUnavailableError(credentials.driver);
        }
        const modelId: string = this.config.LLM_TRANSCRIPTION_MODEL;
        if (this.config.DEPLOYMENT_MODE === 'hosted' && !this.pricing.hasSecondPrice(modelId)) {
            throw new LlmTranscriptionUnavailableError('gateway', 'unpriced');
        }
        return { driver: 'gateway', credentials: { ...credentials, modelId } };
    }

    private async prepare(request: LlmTranscriptionRequest, spec: LlmTaskSpec, route: Route): Promise<Call> {
        const seconds: number = request.durationSeconds ?? TRANSCRIPTION_ESTIMATE_SECONDS;
        return {
            callId: IdUtil.newId(),
            request,
            spec,
            route,
            requestHash: HashUtil.sha256(`${spec.task}:${request.mediaType}:${HashUtil.sha256(request.audio)}`),
            estimateMicros: await this.pricing.secondsCostMicros(route.credentials.modelId, seconds)
        };
    }

    private async assertRoom(call: Call): Promise<void> {
        try {
            await this.ledger.assertRoom(call.request.feature, call.spec.task, call.estimateMicros);
        } catch (error: unknown) {
            if (error instanceof CapReachedError) {
                await this.ledger.record(this.entryOf(call, 'cap_reached', null, null));
            }
            throw error;
        }
    }

    private driverOf(route: Route): TranscriptionDriver {
        return route.driver === 'mock' ? this.mock : this.gateway;
    }

    private async run(call: Call): Promise<TranscriptionDriverResult> {
        const startedAt: number = performance.now();
        try {
            return await this.driverOf(call.route).transcribe({
                credentials: call.route.credentials,
                audio: call.request.audio,
                mediaType: call.request.mediaType,
                spec: call.spec
            });
        } catch (error: unknown) {
            await this.ledger.record({
                ...this.entryOf(call, 'failed', null, call.request.durationSeconds ?? null),
                latencyMs: Math.round(performance.now() - startedAt),
                attempts: this.attemptsOf(error)
            });
            throw error;
        }
    }

    private attemptsOf(error: unknown): number {
        const attempts: unknown = typeof error === 'object' && error !== null ? (error as { attempts?: unknown }).attempts : undefined;
        return typeof attempts === 'number' ? attempts : 1;
    }

    private async finish(call: Call, result: TranscriptionDriverResult): Promise<LlmTranscriptionResponse> {
        const durationSeconds: number = result.durationSeconds ?? call.request.durationSeconds ?? 0;
        const gatewayCostMicros: number | null =
            result.providerCostUsd === null ? null : await this.pricing.usdToMicros(result.providerCostUsd);
        const costMicros: number =
            gatewayCostMicros ?? (await this.pricing.secondsCostMicros(call.route.credentials.modelId, durationSeconds));
        await this.ledger.record({ ...this.entryOf(call, 'answered', result, durationSeconds), costMicros, gatewayCostMicros });
        return { text: result.text, durationSeconds, costMicros, callId: call.callId };
    }

    private entryOf(call: Call, outcome: LlmOutcome, result: TranscriptionDriverResult | null, seconds: number | null): LlmLedgerEntry {
        return {
            callId: call.callId,
            task: call.spec.task,
            feature: call.request.feature,
            driver: call.route.driver,
            modelId: call.route.credentials.modelId,
            servedModelId: result?.servedModelId ?? null,
            usage: EMPTY_USAGE,
            costMicros: 0,
            gatewayCostMicros: null,
            estimateMicros: call.estimateMicros,
            latencyMs: result?.latencyMs ?? 0,
            attempts: result?.attempts ?? 0,
            outcome,
            requestHash: call.requestHash,
            referenceId: call.request.referenceId ?? null,
            audioMs: seconds === null ? null : Math.round(seconds * MS_PER_SECOND)
        };
    }
}
