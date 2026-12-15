import { describe, expect, it } from 'vitest';
import { ClaudeCodeLineListener } from './claude-code-cli';
import { streamedTextOf } from './claude-code-stream';

function delta(type: string, text: string): string {
    return JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type, text } } });
}

describe('streamedTextOf', () => {
    it('acumula só os deltas de texto e recomeça a cada mensagem', () => {
        const seen: string[] = [];
        const listener: ClaudeCodeLineListener = streamedTextOf((text: string): void => void seen.push(text));

        listener(delta('text_delta', 'Vou '));
        listener(delta('input_json_delta', '{"a"'));
        listener(delta('text_delta', ''));
        listener(JSON.stringify({ type: 'stream_event', event: { type: 'message_start' } }));
        listener(delta('text_delta', 'Você tem'));
        listener('{"type":"result"');

        expect(seen).toEqual(['Vou ', 'Você tem']);
    });
});
