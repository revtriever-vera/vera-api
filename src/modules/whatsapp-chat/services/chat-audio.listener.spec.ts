import { describe, expect, it, vi } from 'vitest';
import { GATEWAY_REFUSALS } from '../../../../test/support/gateway-refusals';
import { providerCallErrorOf } from '../../../core/llm/drivers/provider-failures';
import { LlmProviderUnavailableError, LlmTranscriptionUnavailableError } from '../../../core/llm/llm.errors';
import { LlmTranscriptionPort } from '../../../core/llm/llm-transcription.port';
import { LogService } from '../../../core/observability/log.service';
import { MetricsService } from '../../../core/observability/metrics.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import type { WhatsAppChannel } from '../../whatsapp/services/inbound-dispatch.port';
import { AudioDownload, WhatsAppAudioService } from '../../whatsapp/services/whatsapp-audio.service';
import { InboundAudio, WhatsAppConversationReader } from '../../whatsapp/services/whatsapp-conversation-reader.service';
import { WhatsAppInboundRecorder } from '../../whatsapp/services/whatsapp-inbound-recorder.service';
import type { ResolvedSender } from '../../whatsapp-link/services/link-resolver.service';
import { TranscriptionRequestedPayload } from '../validation/whatsapp-chat-jobs.schemas';
import { ChatAudioListener, Heard } from './chat-audio.listener';
import { ChatTelemetry } from './chat-telemetry.service';
import { WhatsAppChatLogService } from './whatsapp-chat-log.service';
import { WhatsAppChatMetricsService } from './whatsapp-chat-metrics.service';

const SENTINEL: string = 'gastei sentinela-7f3a no mercado';
const PEER: string = '5511999990042';
const SENDER: ResolvedSender = { linkId: 'link-1', companyId: 'company-1', userId: 'user-1', locale: 'pt-BR' };
const CHANNEL: WhatsAppChannel = {
    phoneNumberId: 'phone-1',
    wabaId: null,
    accessToken: 't',
    appSecret: 's',
    verifyToken: 'v',
    displayNumber: null,
    companyId: null
};
const REQUEST: TranscriptionRequestedPayload = { wamid: 'wamid.a1', linkId: 'link-1', channelKey: 'hosted', mediaId: 'media-1' };
const AUDIO_BYTES: Uint8Array = new Uint8Array([1, 2, 3]);
const AT: Date = new Date('2026-11-29T12:00:00.000Z');

function build(
    options: {
        unified?: boolean;
        granted?: boolean;
        audio?: InboundAudio | null;
        download?: AudioDownload;
        transcribed?: string | Error;
    } = {}
) {
    const logCalls: unknown[] = [];
    const logService = {
        info: vi.fn((entry: unknown) => logCalls.push(entry)),
        warn: vi.fn((entry: unknown) => logCalls.push(entry)),
        error: vi.fn((entry: unknown) => logCalls.push(entry))
    };
    const metrics = { count: vi.fn(), observe: vi.fn() };
    const telemetry: ChatTelemetry = new ChatTelemetry(
        new WhatsAppChatLogService(logService as unknown as LogService),
        new WhatsAppChatMetricsService(metrics as unknown as MetricsService)
    );
    const reader = {
        audio: vi
            .fn()
            .mockResolvedValue(options.audio === undefined ? { wamid: REQUEST.wamid, peer: PEER, text: null, at: AT } : options.audio)
    };
    const audios = {
        download: vi.fn().mockResolvedValue(options.download ?? { state: 'ready', bytes: AUDIO_BYTES, durationSeconds: 15 }),
        maxSeconds: (): number => 120
    };
    const outcome: string | Error = options.transcribed ?? SENTINEL;
    const transcription = {
        transcribe:
            outcome instanceof Error
                ? vi.fn().mockRejectedValue(outcome)
                : vi.fn().mockResolvedValue({ text: outcome, durationSeconds: 15, costMicros: 2300, callId: 'c1' })
    };
    const recorder = { transcribed: vi.fn().mockResolvedValue(true) };
    const isGranted = vi.fn().mockResolvedValue(options.granted ?? true);
    const listener: ChatAudioListener = new ChatAudioListener(
        reader as unknown as WhatsAppConversationReader,
        audios as unknown as WhatsAppAudioService,
        transcription as unknown as LlmTranscriptionPort,
        recorder as unknown as WhatsAppInboundRecorder,
        telemetry,
        { isGranted, policy: vi.fn().mockResolvedValue({ unified: options.unified ?? false }) } as never
    );
    return { listener, reader, audios, isGranted, transcription, recorder, logCalls, logService, metrics };
}

async function heard(options: Parameters<typeof build>[0] = {}): Promise<Heard> {
    return build(options).listener.hear(SENDER, REQUEST, CHANNEL);
}

describe('ChatAudioListener', () => {
    it('baixa, transcreve na cota do WhatsApp com a duração do Ogg e grava a transcrição como texto da mensagem', async () => {
        const fixture = build();

        const result: Heard = await fixture.listener.hear(SENDER, REQUEST, CHANNEL);

        expect(result).toEqual({ state: 'heard', peer: PEER, text: SENTINEL, at: AT });
        expect(fixture.audios.download).toHaveBeenCalledWith(CHANNEL, 'media-1');
        expect(fixture.transcription.transcribe).toHaveBeenCalledWith({
            feature: 'whatsapp',
            audio: AUDIO_BYTES,
            mediaType: 'audio/ogg',
            durationSeconds: 15,
            referenceId: 'wamid.a1'
        });
        expect(fixture.recorder.transcribed).toHaveBeenCalledWith('company-1', 'wamid.a1', SENTINEL);
        expect(fixture.logService.info).toHaveBeenCalledWith({
            message: 'whatsapp chat audio heard',
            identifier: 'whatsapp-chat',
            meta: { outcome: 'transcribed', durationSeconds: 15, costMicros: 2300, linkId: 'link-1' }
        });
        expect(fixture.metrics.count).toHaveBeenCalledWith('vera_whatsapp_chat_audio_total', { outcome: 'transcribed' });
    });

    it.each(GATEWAY_REFUSALS)('responde à recusa de privacidade sem repetir o áudio (caso %#)', async (body) => {
        const fixture = build({ transcribed: new LlmProviderUnavailableError(providerCallErrorOf(body, false).logReason, 1) });

        await expect(fixture.listener.hear(SENDER, REQUEST, CHANNEL)).resolves.toMatchObject({
            route: 'audio_unavailable',
            text: expect.stringContaining('regras de privacidade')
        });
        expect(fixture.transcription.transcribe).toHaveBeenCalledTimes(1);
        expect(fixture.recorder.transcribed).not.toHaveBeenCalled();
    });

    it('nunca registra a transcrição nem o número nos logs, em nenhum caminho', async () => {
        const fixtures = [
            build(),
            build({ audio: { wamid: REQUEST.wamid, peer: PEER, text: SENTINEL, at: AT } }),
            build({ transcribed: `   ` }),
            build({ transcribed: new LlmProviderUnavailableError('timeout', 2) })
        ];
        for (const fixture of fixtures) {
            await fixture.listener.hear(SENDER, REQUEST, CHANNEL);
            expect(fixture.logCalls.length).toBeGreaterThan(0);
            expect(JSON.stringify(fixture.logCalls)).not.toContain('sentinela-7f3a');
            expect(JSON.stringify(fixture.logCalls)).not.toContain(PEER);
        }
    });

    it('a mensagem que já tem texto não é transcrita de novo (retry ou entrega duplicada)', async () => {
        const fixture = build({ audio: { wamid: REQUEST.wamid, peer: PEER, text: 'quanto gastei?', at: AT } });

        expect(await fixture.listener.hear(SENDER, REQUEST, CHANNEL)).toEqual({
            state: 'heard',
            peer: PEER,
            text: 'quanto gastei?',
            at: AT
        });
        expect(fixture.audios.download).not.toHaveBeenCalled();
        expect(fixture.transcription.transcribe).not.toHaveBeenCalled();
        expect(fixture.recorder.transcribed).not.toHaveBeenCalled();
    });

    it('a revogação entre a entrada e o job impede até o download do áudio', async () => {
        const fixture = build({ granted: false });

        expect(await fixture.listener.hear(SENDER, REQUEST, CHANNEL)).toMatchObject({
            state: 'reply',
            route: 'no_consent',
            text: expect.stringContaining('totais agregados')
        });
        expect(fixture.audios.download).not.toHaveBeenCalled();
        expect(fixture.transcription.transcribe).not.toHaveBeenCalled();
    });

    it('revogar durante o download impede a transcrição', async () => {
        const fixture = build({ unified: true });
        fixture.isGranted.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        expect(await fixture.listener.hear(SENDER, REQUEST, CHANNEL)).toMatchObject({
            state: 'reply',
            route: 'no_consent',
            text: expect.stringContaining('perguntas e áudios')
        });
        expect(fixture.audios.download).toHaveBeenCalledOnce();
        expect(fixture.transcription.transcribe).not.toHaveBeenCalled();
    });

    it('a mensagem que sumiu (descartada ou não é áudio) encerra sem nada', async () => {
        const fixture = build({ audio: null });

        expect(await fixture.listener.hear(SENDER, REQUEST, CHANNEL)).toEqual({ state: 'gone' });
        expect(fixture.audios.download).not.toHaveBeenCalled();
    });

    it('longo demais, ilegível ou com falha definitiva da Meta responde sem chamar a transcrição', async () => {
        const tooLong = build({ download: { state: 'too_long' } });
        expect(await tooLong.listener.hear(SENDER, REQUEST, CHANNEL)).toEqual({
            state: 'reply',
            peer: PEER,
            route: 'audio_too_long',
            text: 'Mande áudios de até 2 minutos.'
        });
        expect(tooLong.transcription.transcribe).not.toHaveBeenCalled();
        expect(await heard({ download: { state: 'unreadable' } })).toMatchObject({
            route: 'audio_unclear',
            text: 'Não entendi o áudio. Pode repetir ou escrever?'
        });
        expect(await heard({ download: { state: 'failed' } })).toMatchObject({ route: 'audio_unavailable' });
    });

    it('transcrição vazia recebe "Não entendi o áudio" e não grava texto', async () => {
        const fixture = build({ transcribed: '  ' });

        expect(await fixture.listener.hear(SENDER, REQUEST, CHANNEL)).toMatchObject({
            state: 'reply',
            text: 'Não entendi o áudio. Pode repetir ou escrever?'
        });
        expect(fixture.recorder.transcribed).not.toHaveBeenCalled();
    });

    it('cota sem folga pausa; instalação sem transcrição avisa; provedor fora responde indisponível', async () => {
        expect(await heard({ transcribed: new CapReachedError('whatsapp', '2026-12-01T03:00:00.000Z', null) })).toEqual({
            state: 'paused',
            peer: PEER,
            resetsAt: '2026-12-01T03:00:00.000Z'
        });
        expect(await heard({ transcribed: new LlmTranscriptionUnavailableError('openai_compatible') })).toMatchObject({
            route: 'audio_untranscribable',
            text: 'Esta instalação não transcreve áudio. Mande por texto.'
        });
        expect(await heard({ transcribed: new LlmTranscriptionUnavailableError('gateway', 'unpriced') })).toMatchObject({
            route: 'audio_unavailable'
        });
        expect(await heard({ transcribed: new LlmProviderUnavailableError('timeout', 2) })).toMatchObject({
            route: 'audio_unavailable',
            text: 'A Vera não conseguiu responder agora. Tente de novo em alguns minutos.'
        });
    });

    it('erro inesperado sobe para o job tentar de novo', async () => {
        await expect(heard({ transcribed: new Error('boom') })).rejects.toThrow('boom');
    });
});
