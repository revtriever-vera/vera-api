import { describe, expect, it, vi } from 'vitest';
import { NoticeButtonsService } from './notice-buttons.service';
import { NoticeTypeRegistry } from './notice-type.registry';

const MESSAGE_ID: string = '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e1f';

function build(message: Record<string, unknown> | null, notice: Record<string, unknown> | null = { type: 'recurring_due' }) {
    const registry: NoticeTypeRegistry = new NoticeTypeRegistry();
    registry.register({ type: 'recurring_due', template: 't', group: 'bills', priority: 1 });
    registry.register({ type: 'recurring_week', template: 't', group: 'weekly_summary', priority: 7 });
    registry.register({ type: 'goal_behind', template: 't', group: 'goals', priority: 4 });
    const preferences = { set: vi.fn().mockResolvedValue(undefined) };
    const logs = { buttonTapped: vi.fn() };
    const service: NoticeButtonsService = new NoticeButtonsService(
        { byId: vi.fn().mockResolvedValue(message) } as never,
        { byId: vi.fn().mockResolvedValue(notice) } as never,
        preferences as never,
        registry,
        logs as never,
        { get: () => ({ requestId: 'r', userId: 'u1' }) } as never
    );
    return { service, preferences, logs };
}

const NOTICE_MESSAGE: Record<string, unknown> = {
    id: MESSAGE_ID,
    userId: 'u1',
    kind: 'notice',
    body: 'Linha 1\nLinha 2',
    noticeIds: ['n1']
};

describe('NoticeButtonsService', () => {
    it('"Ver detalhes" devolve o texto completo da mensagem', async () => {
        const { service, preferences } = build(NOTICE_MESSAGE);

        expect(await service.apply('details', MESSAGE_ID, 'pt-BR')).toBe('Linha 1\nLinha 2');
        expect(preferences.set).not.toHaveBeenCalled();
    });

    it('"Não avisar mais" desliga os tipos do grupo do primeiro aviso e diz onde religar', async () => {
        const { service, preferences, logs } = build(NOTICE_MESSAGE);

        expect(await service.apply('stop', MESSAGE_ID, 'pt-BR')).toBe(
            'Pronto, não vou mais avisar sobre Contas a pagar. Para ligar de novo, vá em Configurações › Avisos no app da Vera.'
        );
        expect(preferences.set.mock.calls).toEqual([['u1', 'recurring_due', false]]);
        expect(logs.buttonTapped).toHaveBeenCalledWith('u1', MESSAGE_ID, 'stop', 'bills');
    });

    it('no resumo, "Pausar resumos" desliga o grupo do resumo da semana', async () => {
        const { service, preferences } = build({ ...NOTICE_MESSAGE, kind: 'summary', noticeIds: [] }, null);

        expect(await service.apply('stop', MESSAGE_ID, 'en')).toContain('Weekly summary');
        expect(preferences.set.mock.calls).toEqual([['u1', 'recurring_week', false]]);
    });

    it('mensagem de outra pessoa, apagada, ou com o aviso apagado: responde que o aviso não está mais disponível', async () => {
        const gone: string = 'Esse aviso não está mais disponível. Os avisos de agora estão no app da Vera.';
        expect(await build({ ...NOTICE_MESSAGE, userId: 'u2' }).service.apply('details', MESSAGE_ID, 'pt-BR')).toBe(gone);
        expect(await build(null).service.apply('stop', MESSAGE_ID, 'pt-BR')).toBe(gone);
        const orphan = build(NOTICE_MESSAGE, null);
        expect(await orphan.service.apply('stop', MESSAGE_ID, 'pt-BR')).toBe(gone);
        expect(orphan.preferences.set).not.toHaveBeenCalled();
    });
});
