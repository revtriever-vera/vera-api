import { DEFAULT_MODEL_ID, DEFAULT_TRANSCRIPTION_MODEL_ID } from '../src/core/llm/config/llm.config';
import { checkGatewayPrivacy, GatewayModels } from './check-gateway-privacy-core';

const PRIMARY: string = process.env['LLM_MODEL']?.trim() || process.env['LLM_MODEL_ID']?.trim() || DEFAULT_MODEL_ID;
const MODELS: GatewayModels = {
    text: PRIMARY,
    image: process.env['LLM_VISION_MODEL']?.trim() || PRIMARY,
    audio: process.env['LLM_TRANSCRIPTION_MODEL']?.trim() || DEFAULT_TRANSCRIPTION_MODEL_ID
};

async function main(): Promise<void> {
    globalThis.AI_SDK_LOG_WARNINGS = false;
    process.exitCode = await checkGatewayPrivacy(MODELS, process.env['AI_GATEWAY_API_KEY'], (line: string): void => {
        process.stdout.write(line);
    });
}

void main();
