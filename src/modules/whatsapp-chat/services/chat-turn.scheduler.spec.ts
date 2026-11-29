import { describe, expect, it, vi } from 'vitest';
import { QueuePublisherPort } from '../../../core/queue/queue.types';
import { PaidUsageMeter } from '../../../core/usage/services/paid-usage-meter.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import type { InboundMessage, WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import { WhatsAppChannelService } from '../../whatsapp/services/whatsapp-channel.service';
import { ChatLimitsService, QuestionAllowance } from './chat-limits.service';
import { ChatTurnScheduler, ScheduleOutcome } from './chat-turn.scheduler';

const CHANNEL: WhatsAppChannel = {
    phoneNumberId: 'phone-1',
    wabaId: null,
    accessToken: 't',
    appSecret: 's',
    verifyToken: 'v',
    displayNumber: null,
    companyId: null
};
const AUDIO: InboundMessage = {
    wamid: 'wamid.a1',
    from: '5511999990001',
    phoneNumberId: 'phone-1',
    kind: 'audio',
    media: { id: 'media-1', mimeType: 'audio/ogg; codecs=opus', voice: true },
    contextWamid: 'wamid.0',
    timestamp: new Date()
};

function build(options: { allowance?: QuestionAllowance; capped?: boolean } = {}) {
    const limits = { allowQuestion: vi.fn().mockResolvedValue(options.allowance ?? 'allowed') };
    const meter = {
        assertRoom:
            options.capped === true
                ? vi.fn().mockRejectedValue(new CapReachedError('whatsapp', '2026-12-01T03:00:00.000Z', null))
                : vi.fn().mockResolvedValue(undefined)
    };
    const publisher = { publish: vi.fn().mockResolvedValue(undefined) };
    const channels = { keyOf: vi.fn().mockReturnValue('hosted') };
    const scheduler: ChatTurnScheduler = new ChatTurnScheduler(
        limits as unknown as ChatLimitsService,
        meter as unknown as PaidUsageMeter,
        publisher as unknown as QueuePublisherPort,
        channels as unknown as WhatsAppChannelService,
        { WHATSAPP_CHAT_COALESCE_MS: 2500 } as never
    );
    return { scheduler, limits, meter, publisher };
}

describe('ChatTurnScheduler.listen', () => {
    it('confere o limite por pessoa e a folga da cota antes de enfileirar a transcrição com jobId pelo wamid', async () => {
        const { scheduler, limits, meter, publisher } = build();

        const outcome: ScheduleOutcome = await scheduler.listen('link-1', AUDIO, CHANNEL);

        expect(outcome).toEqual({ state: 'queued' });
        expect(limits.allowQuestion).toHaveBeenCalledWith('link-1');
        expect(meter.assertRoom).toHaveBeenCalledWith({ feature: 'whatsapp', task: 'audio_transcribe', estimateMicros: 10_000 });
        expect(publisher.publish).toHaveBeenCalledWith(
            'vera-whatsapp',
            'whatsapp.transcription.requested',
            { wamid: 'wamid.a1', linkId: 'link-1', channelKey: 'hosted', mediaId: 'media-1', contextWamid: 'wamid.0' },
            { jobId: 'wa-transcribe-wamid.a1', attempts: 3, backoffDelayMs: 3000 }
        );
    });

    it('acima do limite por pessoa ou sem folga na cota, nada é enfileirado (nada é baixado)', async () => {
        const limited = build({ allowance: 'limited_notice' });
        expect(await limited.scheduler.listen('link-1', AUDIO, CHANNEL)).toEqual({ state: 'limited', notice: true });
        expect(limited.meter.assertRoom).not.toHaveBeenCalled();
        expect(limited.publisher.publish).not.toHaveBeenCalled();

        const capped = build({ capped: true });
        expect(await capped.scheduler.listen('link-1', AUDIO, CHANNEL)).toEqual({
            state: 'cap_reached',
            resetsAt: '2026-12-01T03:00:00.000Z'
        });
        expect(capped.publisher.publish).not.toHaveBeenCalled();
    });
});

describe('ChatTurnScheduler.schedule', () => {
    it('o texto conta no limite por pessoa; o áudio transcrito já contou ao chegar', async () => {
        const text = build();
        await text.scheduler.schedule('link-1', { ...AUDIO, kind: 'text', text: 'quanto gastei?' });
        expect(text.limits.allowQuestion).toHaveBeenCalledOnce();

        const audio = build({ allowance: 'limited_silent' });
        expect(await audio.scheduler.schedule('link-1', { ...AUDIO, text: 'quanto gastei?' })).toEqual({ state: 'queued' });
        expect(audio.limits.allowQuestion).not.toHaveBeenCalled();
        expect(audio.meter.assertRoom).toHaveBeenCalledWith({ feature: 'whatsapp', task: 'ask_vera', estimateMicros: 10_000 });
        expect(audio.publisher.publish).toHaveBeenCalledWith(
            'vera-whatsapp',
            'whatsapp.turn.requested',
            { wamid: 'wamid.a1', linkId: 'link-1', contextWamid: 'wamid.0' },
            expect.objectContaining({ jobId: 'wa-turn-wamid.a1', delayMs: 2500 })
        );
    });
});
