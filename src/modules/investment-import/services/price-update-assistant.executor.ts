import { Injectable } from '@nestjs/common';
import { JsonObject } from '../../../core/llm/llm.types';
import { ActionChoice, ActionOutcome, AssistantActionExecutorPort } from '../../assistant-chat/services/assistant-action-executor.port';
import { MANUAL_PRICE_UPDATE_TOOL, PriceUpdateAssistantService } from './price-update-assistant.service';

@Injectable()
export class PriceUpdateExecutor extends AssistantActionExecutorPort {
    public readonly tool: string = MANUAL_PRICE_UPDATE_TOOL;

    public constructor(private readonly assistant: PriceUpdateAssistantService) {
        super();
    }

    public async stateOf(payload: JsonObject): Promise<string> {
        return this.assistant.stateOf(payload);
    }

    public async execute(payload: JsonObject, _choice: ActionChoice | null): Promise<ActionOutcome> {
        return { text: await this.assistant.confirm(payload), reference: null };
    }
}
