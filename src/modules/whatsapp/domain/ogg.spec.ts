import { describe, expect, it } from 'vitest';
import { oggDurationSeconds, syntheticVoiceNote } from './ogg';

describe('oggDurationSeconds', () => {
    it('lê a duração pela posição de grânulo da última página, a 48 kHz', () => {
        expect(oggDurationSeconds(syntheticVoiceNote(15, new Uint8Array([1, 2, 3])))).toBe(15);
        expect(oggDurationSeconds(syntheticVoiceNote(121.5, new Uint8Array([4])))).toBe(121.5);
    });

    it('ignora lixo depois da última página', () => {
        const note: Uint8Array = syntheticVoiceNote(4, new Uint8Array([9]));
        const padded: Uint8Array = new Uint8Array(note.length + 40);
        padded.set(note, 0);

        expect(oggDurationSeconds(padded)).toBe(4);
    });

    it('devolve null para o que não é Ogg ou não tem áudio', () => {
        expect(oggDurationSeconds(new TextEncoder().encode('isto não é um ogg, só texto qualquer'))).toBeNull();
        expect(oggDurationSeconds(new Uint8Array())).toBeNull();
        expect(oggDurationSeconds(syntheticVoiceNote(0, new Uint8Array([1])))).toBeNull();
    });

    it('cada nota sintética é única pela semente', () => {
        expect(syntheticVoiceNote(3, new Uint8Array([1]))).not.toEqual(syntheticVoiceNote(3, new Uint8Array([2])));
    });
});
