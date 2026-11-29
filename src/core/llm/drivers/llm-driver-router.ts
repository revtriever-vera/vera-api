import { Injectable } from '@nestjs/common';
import { LlmDriverName } from '../llm.types';
import { ClaudeCodeLlmDriver } from './claude-code-llm.driver';
import { GatewayLlmDriver } from './gateway-llm.driver';
import { LlmDriver } from './llm-driver';
import { MockLlmDriver } from './mock-llm.driver';
import { OpenAiCompatibleLlmDriver } from './openai-compatible-llm.driver';

@Injectable()
export class LlmDriverRouter {
    public constructor(
        private readonly gateway: GatewayLlmDriver,
        private readonly openaiCompatible: OpenAiCompatibleLlmDriver,
        private readonly mock: MockLlmDriver,
        private readonly claudeCode: ClaudeCodeLlmDriver
    ) {}

    public driverFor(name: LlmDriverName): LlmDriver {
        const drivers: Readonly<Record<LlmDriverName, LlmDriver>> = {
            gateway: this.gateway,
            openai_compatible: this.openaiCompatible,
            mock: this.mock,
            claude_code: this.claudeCode
        };
        return drivers[name];
    }
}
