import { describe, expect, it, vi } from 'vitest';
import { NoticeChannelUnavailableError } from '../domain/notices.errors';
import { NoticeChannelService } from './notice-channel.service';

function build(options: { enabled?: boolean; state?: string; linkId?: string | null; choice?: string | null } = {}) {
    const choices = { choose: vi.fn().mockResolvedValue(undefined), choiceOf: vi.fn().mockResolvedValue(options.choice ?? null) };
    const service: NoticeChannelService = new NoticeChannelService(
        choices as never,
        { stateOf: vi.fn().mockResolvedValue(options.state ?? 'available') } as never,
        { liveLinkIdOfUser: vi.fn().mockResolvedValue(options.linkId === undefined ? 'link-1' : options.linkId) } as never,
        { whatsapp: { enabled: options.enabled ?? true, maxTemplatesPerMonth: 12 } } as never
    );
    return { service, choices };
}

describe('NoticeChannelService', () => {
    it('Premium com número vinculado: WhatsApp por padrão, e-mail quando a pessoa escolheu', async () => {
        expect(await build().service.viewOf('u1')).toEqual({ current: 'whatsapp', options: ['whatsapp', 'email'] });
        expect(await build({ choice: 'email' }).service.viewOf('u1')).toEqual({ current: 'email', options: ['whatsapp', 'email'] });
        expect(await build({ state: 'paused' }).service.channelFor('u1')).toBe('whatsapp');
    });

    it('e-mail para quem é Free, não tem vínculo, ou com a chave desligada, mesmo que tenha escolhido WhatsApp', async () => {
        const emailOnly = { current: 'email', options: ['email'] };
        expect(await build({ state: 'premium_required', choice: 'whatsapp' }).service.viewOf('u1')).toEqual(emailOnly);
        expect(await build({ linkId: null }).service.viewOf('u1')).toEqual(emailOnly);
        expect(await build({ enabled: false }).service.viewOf('u1')).toEqual(emailOnly);
        expect(await build({ state: 'disabled' }).service.viewOf('u1')).toEqual(emailOnly);
    });

    it('troca de canal: grava a escolha; pedir WhatsApp sem poder responde 422', async () => {
        const ok = build();
        expect(await ok.service.choose('u1', 'email')).toEqual({ current: 'email', options: ['whatsapp', 'email'] });
        expect(ok.choices.choose).toHaveBeenCalledWith('u1', 'email');

        const free = build({ state: 'premium_required' });
        await expect(free.service.choose('u1', 'whatsapp')).rejects.toBeInstanceOf(NoticeChannelUnavailableError);
        expect(free.choices.choose).not.toHaveBeenCalled();
        expect(await free.service.choose('u1', 'email')).toEqual({ current: 'email', options: ['email'] });
    });
});
