import { isDeepStrictEqual } from 'node:util';
import type { GatewayProviderOptions } from '@ai-sdk/gateway';
import { createGateway, generateText, transcribe } from 'ai';
import type { LanguageModel, ModelMessage, TranscriptionModel } from 'ai';
import type { LlmCredentials } from '../llm.types';
import { fieldValueOf, providerCallErrorOf } from './provider-failures';

type TextModel = Exclude<LanguageModel, string>;
type AudioModel = Exclude<TranscriptionModel, string>;
type Gateway = ReturnType<typeof createGateway>;
type Credentials = Pick<LlmCredentials, 'apiKey' | 'modelId'> & { readonly driver?: LlmCredentials['driver'] };
type PrivacyOptions = Required<Pick<GatewayProviderOptions, 'zeroDataRetention' | 'disallowPromptTraining'>> &
    Pick<GatewayProviderOptions, 'only'>;

interface TextInput {
    readonly messages: ModelMessage[];
    readonly system?: string;
    readonly maxOutputTokens: number;
    readonly temperature?: number;
    readonly abortSignal?: AbortSignal;
}

interface GatewaySettings<Model> {
    readonly model: Model;
    readonly providerOptions: { gateway: PrivacyOptions };
    readonly maxRetries: 0;
}

function policyOf(provider: string | null): PrivacyOptions {
    const privacy: PrivacyOptions = { zeroDataRetention: true, disallowPromptTraining: true };
    return provider === null ? privacy : { ...privacy, only: [provider] };
}

function guardedFetch(provider: string | null): typeof fetch {
    const expected: PrivacyOptions = policyOf(provider);
    return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
        if (!isDeepStrictEqual(fieldValueOf(body, ['providerOptions', 'gateway']), expected)) {
            throw new Error('Missing or invalid gateway privacy options');
        }
        return fetch(input, { ...init, redirect: 'error' });
    };
}

function settingsOf<Model>(
    credentials: Credentials,
    provider: string | null,
    select: (gateway: Gateway, modelId: string) => Model
): GatewaySettings<Model> {
    if (credentials.driver === 'openai_compatible') {
        throw new Error('Self-hosted model credentials cannot be used with the gateway');
    }
    const { apiKey, modelId }: Credentials = credentials;
    const gateway: Gateway = createGateway({ apiKey, fetch: guardedFetch(provider) });
    return { model: select(gateway, modelId), providerOptions: { gateway: policyOf(provider) }, maxRetries: 0 };
}

export function gatewayTextSettings(credentials: Credentials): GatewaySettings<TextModel> {
    const provider: string = credentials.modelId.split('/')[0] ?? credentials.modelId;
    return settingsOf(credentials, provider, (gateway: Gateway, modelId: string): TextModel => gateway(modelId));
}

export function gatewayTranscriptionSettings(credentials: Credentials): GatewaySettings<AudioModel> {
    return settingsOf(credentials, null, (gateway: Gateway, modelId: string): AudioModel => gateway.transcriptionModel(modelId));
}

async function gatewayResult<Result>(request: Promise<Result>, signal?: AbortSignal): Promise<Result> {
    try {
        return await request;
    } catch (error: unknown) {
        throw providerCallErrorOf(error, signal?.aborted === true);
    }
}

export function generateGatewayText(credentials: Credentials, input: TextInput): ReturnType<typeof generateText> {
    return gatewayResult(generateText({ ...input, ...gatewayTextSettings(credentials) }), input.abortSignal);
}

export function transcribeGatewayAudio(
    credentials: Credentials,
    audio: Uint8Array,
    abortSignal: AbortSignal
): ReturnType<typeof transcribe> {
    return gatewayResult(transcribe({ audio, abortSignal, ...gatewayTranscriptionSettings(credentials) }), abortSignal);
}
