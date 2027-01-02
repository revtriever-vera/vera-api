import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateGatewayText, transcribeGatewayAudio } from '../src/core/llm/drivers/gateway-privacy';
import { providerCallErrorOf } from '../src/core/llm/drivers/provider-failures';

type Input = 'text' | 'image' | 'audio';
export type GatewayModels = Readonly<Record<Input, string>>;

const TIMEOUT_MS: number = 60_000;

function messagesOf(input: 'text' | 'image'): Parameters<typeof generateGatewayText>[1]['messages'] {
    const prompt: string = 'Reply with OK.';
    if (input === 'text') {
        return [{ role: 'user', content: prompt }];
    }
    const image: Buffer = readFileSync(join(__dirname, '../test/fixtures/investment-import/generated/prints/tela-nitida.png'));
    return [
        {
            role: 'user',
            content: [
                { type: 'text', text: prompt },
                { type: 'image', image, mediaType: 'image/png' }
            ]
        }
    ];
}

async function probe(input: Input, apiKey: string, modelId: string, abortSignal: AbortSignal): Promise<boolean> {
    if (input === 'audio') {
        const audio: Buffer = readFileSync(join(__dirname, '../evals/cases/audio_transcribe/audio/pergunta-gastos-mes.ogg'));
        const result: Awaited<ReturnType<typeof transcribeGatewayAudio>> = await transcribeGatewayAudio(
            { apiKey, modelId },
            audio,
            abortSignal
        );
        return result.text.trim().length > 0;
    }
    const result: Awaited<ReturnType<typeof generateGatewayText>> = await generateGatewayText(
        { apiKey, modelId },
        { abortSignal, maxOutputTokens: 2048, messages: messagesOf(input) }
    );
    return result.text.trim().length > 0;
}

async function check(input: Input, model: string, apiKey: string | undefined): Promise<string | null> {
    if (!apiKey?.trim()) {
        return 'missing_key';
    }
    const abortSignal: AbortSignal = AbortSignal.timeout(TIMEOUT_MS);
    try {
        return (await probe(input, apiKey, model, abortSignal)) ? null : 'empty_response';
    } catch (error: unknown) {
        return providerCallErrorOf(error, abortSignal.aborted).logReason;
    }
}

export async function checkGatewayPrivacy(
    models: GatewayModels,
    apiKey: string | undefined,
    write: (line: string) => void
): Promise<0 | 1> {
    let exitCode: 0 | 1 = 0;
    for (const input of ['text', 'image', 'audio'] as const) {
        const model: string = models[input];
        const error: string | null = await check(input, model, apiKey);
        const result: string = `${input}_${error === null ? 'ok' : 'failed'}`;
        write(`${JSON.stringify({ model, result, error })}\n`);
        if (error !== null) {
            exitCode = 1;
        }
    }
    return exitCode;
}
