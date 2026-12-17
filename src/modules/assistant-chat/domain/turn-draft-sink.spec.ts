import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnDraftRow } from './assistant-chat.types';
import { TurnDraftSink } from './turn-draft-sink';

const INTERVAL_MS: number = 100;

function recorder(): { written: TurnDraftRow[]; write: (draft: TurnDraftRow) => Promise<void> } {
    const written: TurnDraftRow[] = [];
    return {
        written,
        write: (draft: TurnDraftRow): Promise<void> => {
            written.push(draft);
            return Promise.resolve();
        }
    };
}

describe('TurnDraftSink', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('grava o primeiro rascunho na hora e, no intervalo seguinte, só o mais recente', async () => {
        const { written, write } = recorder();
        const sink: TurnDraftSink = new TurnDraftSink(write, INTERVAL_MS, vi.fn());

        sink.push({ text: 'Você', tool: null });
        sink.push({ text: 'Você tem', tool: null });
        sink.push({ text: 'Você tem R$', tool: null });
        await vi.advanceTimersByTimeAsync(INTERVAL_MS);

        expect(written.map((draft: TurnDraftRow): string => draft.text)).toEqual(['Você', 'Você tem R$']);
    });

    it('acumula as ferramentas consultadas', async () => {
        const { written, write } = recorder();
        const sink: TurnDraftSink = new TurnDraftSink(write, 0, vi.fn());

        sink.push({ text: '', tool: 'portfolio_overview' });
        await vi.advanceTimersByTimeAsync(0);
        sink.push({ text: '', tool: 'spending_by_category' });
        await vi.advanceTimersByTimeAsync(0);

        expect(written.map((draft: TurnDraftRow): readonly string[] => draft.toolsUsed)).toEqual([
            ['portfolio_overview'],
            ['portfolio_overview', 'spending_by_category']
        ]);
    });

    it('falha ao gravar vai para quem registra e não impede o próximo rascunho', async () => {
        const onFailure = vi.fn();
        const written: string[] = [];
        const write = vi
            .fn()
            .mockRejectedValueOnce(new Error('db down'))
            .mockImplementation((draft: TurnDraftRow): Promise<void> => {
                written.push(draft.text);
                return Promise.resolve();
            });
        const sink: TurnDraftSink = new TurnDraftSink(write, 0, onFailure);

        sink.push({ text: 'Você', tool: null });
        await vi.advanceTimersByTimeAsync(0);
        sink.push({ text: 'Você tem', tool: null });
        await sink.close();

        expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ message: 'db down' }));
        expect(written).toEqual(['Você tem']);
    });

    it('ao fechar, espera a gravação em curso, grava o último rascunho e ignora os seguintes', async () => {
        const { written, write } = recorder();
        const sink: TurnDraftSink = new TurnDraftSink(write, INTERVAL_MS, vi.fn());

        sink.push({ text: 'Você', tool: null });
        sink.push({ text: 'Você tem', tool: null });
        await sink.close();
        sink.push({ text: 'Você tem R$', tool: null });
        await vi.advanceTimersByTimeAsync(INTERVAL_MS * 2);

        expect(written.map((draft: TurnDraftRow): string => draft.text)).toEqual(['Você', 'Você tem']);
    });
});
