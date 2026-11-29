import { describe, expect, it } from 'vitest';
import { transcriptOf } from './claude-code-transcript';

describe('transcriptOf', () => {
    it('sem histórico manda só a mensagem atual', () => {
        expect(transcriptOf([{ role: 'user', content: 'Qual meu patrimônio?' }])).toBe('Qual meu patrimônio?');
        expect(transcriptOf([])).toBe('');
    });

    it('escreve o histórico com papéis e a chamada e o resultado da ferramenta pelo nome', () => {
        const text: string = transcriptOf([
            { role: 'user', content: 'Qual meu patrimônio?' },
            { role: 'assistant', content: [{ kind: 'tool_use', toolUseId: 't1', name: 'net_worth', input: { month: '2026-10' } }] },
            {
                role: 'user',
                content: [
                    { kind: 'tool_result', toolUseId: 't1', content: '{"netWorthCents":100}', isError: false },
                    { kind: 'tool_result', toolUseId: 't9', content: 'boom', isError: true }
                ]
            }
        ]);

        expect(text).toBe(
            [
                'Conversation so far:',
                '',
                '[user] Qual meu patrimônio?',
                '',
                '[assistant] [called the tool net_worth with {"month":"2026-10"}]',
                '',
                'Current message:',
                '[result of the tool net_worth: {"netWorthCents":100}]',
                '[result of the tool t9 (error): boom]'
            ].join('\n')
        );
    });

    it('bloco de texto e de mídia viram linha de texto', () => {
        const text: string = transcriptOf([
            { role: 'user', content: 'a' },
            {
                role: 'user',
                content: [
                    { kind: 'text', text: 'b' },
                    { kind: 'image', mediaType: 'image/png', data: new Uint8Array() }
                ]
            }
        ]);

        expect(text.endsWith('b\n[image image/png]')).toBe(true);
    });
});
