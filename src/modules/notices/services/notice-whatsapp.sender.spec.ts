import { describe, expect, it, vi } from 'vitest';
import { CapReachedError, SendPriceUnavailableError } from '../../../core/usage/usage.errors';
import { AppError } from '../../../shared/errors/app.error';
import type { OutgoingNoticeMessage } from './notice-dispatcher.service';
import { NoticeWhatsAppSender, templateHeadlineOf, WhatsAppAttempt } from './notice-whatsapp.sender';

class FakeWhatsAppError extends AppError {
    public constructor(code: string) {
        super({ code, status: 409 });
    }
}

const MESSAGE_ID: string = '01936f4e-8d3a-7b2c-9f10-2a4b6c8d0e1f';

function messageOf(overrides: Partial<OutgoingNoticeMessage> = {}): OutgoingNoticeMessage {
    return {
        messageId: MESSAGE_ID,
        companyId: 'c1',
        kind: 'notice',
        localDate: '2026-11-28',
        recipient: { userId: 'u1', email: 'a@example.com', firstName: 'Ana', locale: 'pt-BR' },
        title: 'Amanhã vence Conta de luz: R$ 189,90.',
        body: 'Amanhã vence Conta de luz: R$ 189,90.\nHoje cai o provento de ITUB4.',
        lines: [
            { noticeId: 'n1', type: 'recurring_due', group: 'bills', text: 'Amanhã vence Conta de luz: R$ 189,90.', path: '/' },
            { noticeId: 'n2', type: 'portfolio_payment_today', group: 'income_maturity', text: 'Hoje cai o provento de ITUB4.', path: '/' }
        ],
        ...overrides
    };
}

interface Fakes {
    readonly outbound: { enqueueInteractive: ReturnType<typeof vi.fn>; enqueueTemplate: ReturnType<typeof vi.fn> };
    readonly window: { isOpen: ReturnType<typeof vi.fn> };
    readonly links: { liveLinkIdOfUser: ReturnType<typeof vi.fn>; contactOf: ReturnType<typeof vi.fn> };
    readonly gate: { stateOf: ReturnType<typeof vi.fn> };
    readonly sendMeter: { estimate: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> };
    readonly usage: { assertRoom: ReturnType<typeof vi.fn> };
    readonly messages: { templatesOfUserBetween: ReturnType<typeof vi.fn> };
}

function build(open: boolean, overrides: Partial<Fakes> = {}): { sender: NoticeWhatsAppSender; fakes: Fakes } {
    const fakes: Fakes = {
        outbound: { enqueueInteractive: vi.fn().mockResolvedValue('wa-text'), enqueueTemplate: vi.fn().mockResolvedValue('wa-template') },
        window: { isOpen: vi.fn().mockResolvedValue(open) },
        links: {
            liveLinkIdOfUser: vi.fn().mockResolvedValue('link-1'),
            contactOf: vi.fn().mockResolvedValue({ linkId: 'link-1', peer: '5511999990000', locale: 'pt-BR' })
        },
        gate: { stateOf: vi.fn().mockResolvedValue('available') },
        sendMeter: { estimate: vi.fn().mockResolvedValue(40_000), record: vi.fn().mockResolvedValue(undefined) },
        usage: { assertRoom: vi.fn().mockResolvedValue(undefined) },
        messages: { templatesOfUserBetween: vi.fn().mockResolvedValue(0) },
        ...overrides
    };
    const sender: NoticeWhatsAppSender = new NoticeWhatsAppSender(
        fakes.outbound as never,
        fakes.window as never,
        fakes.links as never,
        fakes.gate as never,
        fakes.sendMeter as never,
        fakes.usage as never,
        fakes.messages as never,
        { whatsapp: { enabled: true, maxTemplatesPerMonth: 12 } } as never
    );
    return { sender, fakes };
}

describe('NoticeWhatsAppSender', () => {
    it('janela aberta: texto com o botão "Não avisar mais", sem template e sem lançar custo', async () => {
        const { sender, fakes } = build(true);

        const attempt: WhatsAppAttempt = await sender.send(messageOf());

        expect(attempt).toEqual({ kind: 'sent', result: { channel: 'whatsapp', format: 'text', providerMessageId: 'wa-text' } });
        expect(fakes.outbound.enqueueInteractive).toHaveBeenCalledWith('5511999990000', {
            body: messageOf().body,
            choices: [{ id: `ntc:stop:${MESSAGE_ID}`, title: 'Não avisar mais' }]
        });
        expect(fakes.outbound.enqueueTemplate).not.toHaveBeenCalled();
        expect(fakes.sendMeter.record).not.toHaveBeenCalled();
    });

    it('janela fechada: template vera_aviso com o título e "E mais N avisos", os dois botões e o custo de utilidade', async () => {
        const { sender, fakes } = build(false);

        const attempt: WhatsAppAttempt = await sender.send(messageOf());

        expect(attempt).toEqual({ kind: 'sent', result: { channel: 'whatsapp', format: 'template', providerMessageId: 'wa-template' } });
        expect(fakes.outbound.enqueueTemplate).toHaveBeenCalledWith(
            '5511999990000',
            'vera_aviso',
            'pt_BR',
            ['Amanhã vence Conta de luz: R$ 189,90. E mais 1 aviso.'],
            [`ntc:details:${MESSAGE_ID}`, `ntc:stop:${MESSAGE_ID}`]
        );
        expect(fakes.usage.assertRoom).toHaveBeenCalledWith({ feature: 'whatsapp', task: 'notice', estimateMicros: 40_000 });
        expect(fakes.sendMeter.record).toHaveBeenCalledWith({
            kind: 'whatsapp_template',
            category: 'utility',
            task: 'notice',
            referenceId: MESSAGE_ID
        });
        expect(fakes.messages.templatesOfUserBetween).toHaveBeenCalledWith('u1', '2026-11-01', '2026-11-28');
    });

    it('a janela fecha entre a leitura e o envio: tenta o template', async () => {
        const { sender, fakes } = build(true);
        fakes.outbound.enqueueInteractive.mockRejectedValue(new FakeWhatsAppError('whatsapp.window_closed'));

        const attempt: WhatsAppAttempt = await sender.send(messageOf());

        expect(attempt.kind).toBe('sent');
        expect(fakes.outbound.enqueueTemplate).toHaveBeenCalledTimes(1);
    });

    it('cai para e-mail sem vínculo, com a cota pausada, no teto do mês, sem cota, sem template ou sem preço', async () => {
        const cases: [Partial<Fakes>, string][] = [
            [{ links: { liveLinkIdOfUser: vi.fn().mockResolvedValue(null), contactOf: vi.fn() } }, 'no_link'],
            [{ gate: { stateOf: vi.fn().mockResolvedValue('paused') } }, 'cost_paused'],
            [{ messages: { templatesOfUserBetween: vi.fn().mockResolvedValue(12) } }, 'template_limit'],
            [{ usage: { assertRoom: vi.fn().mockRejectedValue(new CapReachedError('whatsapp', null, null)) } }, 'cap_reached'],
            [
                {
                    outbound: {
                        enqueueInteractive: vi.fn(),
                        enqueueTemplate: vi.fn().mockRejectedValue(new FakeWhatsAppError('whatsapp.template_unavailable'))
                    }
                },
                'template_unavailable'
            ],
            [
                { sendMeter: { estimate: vi.fn().mockRejectedValue(new SendPriceUnavailableError('utility')), record: vi.fn() } },
                'price_unavailable'
            ]
        ];
        for (const [overrides, reason] of cases) {
            const { sender, fakes } = build(false, overrides);
            expect(await sender.send(messageOf())).toEqual({ kind: 'fallback', reason });
            expect(fakes.sendMeter.record).not.toHaveBeenCalled();
        }
    });

    it('erro inesperado relança, para a entrega tentar de novo', async () => {
        const { sender } = build(false, {
            outbound: { enqueueInteractive: vi.fn(), enqueueTemplate: vi.fn().mockRejectedValue(new Error('redis down')) }
        });

        await expect(sender.send(messageOf())).rejects.toThrow('redis down');
    });

    it('o resumo usa vera_resumo com o título puro; um aviso só não ganha "E mais"; inglês usa en', async () => {
        const { sender, fakes } = build(false);

        await sender.send(messageOf({ kind: 'summary', title: '2 proventos nesta semana.' }));

        expect(fakes.outbound.enqueueTemplate).toHaveBeenCalledWith(
            '5511999990000',
            'vera_resumo',
            'pt_BR',
            ['2 proventos nesta semana.'],
            expect.any(Array)
        );
        const single: OutgoingNoticeMessage = messageOf({ lines: messageOf().lines.slice(0, 1) });
        expect(templateHeadlineOf(single)).toBe('Amanhã vence Conta de luz: R$ 189,90.');
        const english: OutgoingNoticeMessage = messageOf({
            title: 'Bill due tomorrow.',
            recipient: { ...messageOf().recipient, locale: 'en' },
            lines: [...messageOf().lines, ...messageOf().lines]
        });
        expect(templateHeadlineOf(english)).toBe('Bill due tomorrow. And 3 more notices.');
    });

    it('o resumo com a janela aberta vai como texto completo com o botão "Pausar resumos", sem custo', async () => {
        const { sender, fakes } = build(true);

        await sender.send(messageOf({ kind: 'summary' }));

        expect(fakes.outbound.enqueueInteractive).toHaveBeenCalledWith('5511999990000', {
            body: messageOf().body,
            choices: [{ id: `ntc:stop:${MESSAGE_ID}`, title: 'Pausar resumos' }]
        });
        expect(fakes.sendMeter.record).not.toHaveBeenCalled();
    });
});
