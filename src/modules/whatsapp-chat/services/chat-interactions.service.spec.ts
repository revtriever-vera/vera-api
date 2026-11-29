import { describe, expect, it, vi } from 'vitest';
import { ChatInteractionsService } from './chat-interactions.service';

const MESSAGE_ID: string = '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e1f';

function build(notices: { apply: ReturnType<typeof vi.fn> } | null): ChatInteractionsService {
    return new ChatInteractionsService({} as never, { notices: () => notices } as never);
}

describe('ChatInteractionsService.button com avisos', () => {
    it('leva "Ver detalhes" e "Não avisar mais" à central de avisos', async () => {
        const notices = { apply: vi.fn().mockResolvedValue('texto') };
        const service: ChatInteractionsService = build(notices);

        expect(await service.button('link', { buttonPayload: `ntc:details:${MESSAGE_ID}` } as never, 'pt-BR')).toBe('texto');
        await service.button('link', { buttonPayload: `ntc:stop:${MESSAGE_ID}` } as never, 'en');

        expect(notices.apply.mock.calls).toEqual([
            ['details', MESSAGE_ID, 'pt-BR'],
            ['stop', MESSAGE_ID, 'en']
        ]);
    });

    it('ação desconhecida ou central ausente não responde nada', async () => {
        const notices = { apply: vi.fn() };
        expect(await build(notices).button('link', { buttonPayload: `ntc:other:${MESSAGE_ID}` } as never, 'pt-BR')).toBeNull();
        expect(await build(null).button('link', { buttonPayload: `ntc:stop:${MESSAGE_ID}` } as never, 'pt-BR')).toBeNull();
        expect(notices.apply).not.toHaveBeenCalled();
    });
});
