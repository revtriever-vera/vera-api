import { LlmTextListener } from '../llm.types';
import { ClaudeCodeLineListener } from './claude-code-cli';
import { ClaudeCodeStreamEvent, claudeCodeStreamEventSchema } from './claude-code-output.schemas';

const MESSAGE_START: string = 'message_start';
const TEXT_DELTA: string = 'text_delta';

function eventOf(line: string): ClaudeCodeStreamEvent['event'] | null {
    try {
        const parsed: ReturnType<typeof claudeCodeStreamEventSchema.safeParse> = claudeCodeStreamEventSchema.safeParse(JSON.parse(line));
        return parsed.success ? parsed.data.event : null;
    } catch {
        return null;
    }
}

export function streamedTextOf(onText: LlmTextListener): ClaudeCodeLineListener {
    let written: string = '';
    return (line: string): void => {
        const event: ClaudeCodeStreamEvent['event'] | null = eventOf(line);
        if (event?.type === MESSAGE_START) {
            written = '';
            return;
        }
        const delta: string | undefined = event?.delta?.type === TEXT_DELTA ? event.delta.text : undefined;
        if (delta === undefined || delta === '') {
            return;
        }
        written += delta;
        onText(written);
    };
}
