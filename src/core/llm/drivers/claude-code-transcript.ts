import { LlmContentBlock, LlmMessage } from '../llm.types';

const ROLE_LABELS: Readonly<Record<LlmMessage['role'], string>> = { user: 'user', assistant: 'assistant' };
const HISTORY_HEADER: string = 'Conversation so far:';
const CURRENT_HEADER: string = 'Current message:';

type ToolNames = ReadonlyMap<string, string>;

function toolNamesOf(messages: readonly LlmMessage[]): ToolNames {
    const names: Map<string, string> = new Map<string, string>();
    for (const message of messages) {
        const blocks: readonly LlmContentBlock[] = typeof message.content === 'string' ? [] : message.content;
        blocks.forEach((block: LlmContentBlock): void => {
            if (block.kind === 'tool_use') {
                names.set(block.toolUseId, block.name);
            }
        });
    }
    return names;
}

function blockOf(block: LlmContentBlock, names: ToolNames): string {
    if (block.kind === 'text') {
        return block.text;
    }
    if (block.kind === 'tool_use') {
        return `[called the tool ${block.name} with ${JSON.stringify(block.input)}]`;
    }
    if (block.kind === 'tool_result') {
        const name: string = names.get(block.toolUseId) ?? block.toolUseId;
        return `[result of the tool ${name}${block.isError ? ' (error)' : ''}: ${block.content}]`;
    }
    return `[${block.kind} ${block.mediaType}]`;
}

function textOf(message: LlmMessage, names: ToolNames): string {
    if (typeof message.content === 'string') {
        return message.content;
    }
    return message.content.map((block: LlmContentBlock): string => blockOf(block, names)).join('\n');
}

export function transcriptOf(messages: readonly LlmMessage[]): string {
    const current: LlmMessage | undefined = messages.at(-1);
    if (current === undefined) {
        return '';
    }
    const names: ToolNames = toolNamesOf(messages);
    const history: readonly LlmMessage[] = messages.slice(0, -1);
    if (history.length === 0) {
        return textOf(current, names);
    }
    const lines: string[] = history.map((message: LlmMessage): string => `[${ROLE_LABELS[message.role]}] ${textOf(message, names)}`);
    return `${HISTORY_HEADER}\n\n${lines.join('\n\n')}\n\n${CURRENT_HEADER}\n${textOf(current, names)}`;
}
