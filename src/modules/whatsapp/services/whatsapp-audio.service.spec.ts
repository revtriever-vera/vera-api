import { describe, expect, it, vi } from 'vitest';
import { LlmTranscriptionPort } from '../../../core/llm/llm-transcription.port';
import { TranscriptionAvailability } from '../../../core/llm/llm.types';
import { syntheticVoiceNote } from '../domain/ogg';
import { MediaDownload, WhatsAppChannel } from '../domain/whatsapp.types';
import { WhatsAppCloudPort, WhatsAppGraphError } from '../ports/whatsapp-cloud.port';
import { WhatsAppAudioService } from './whatsapp-audio.service';

const CHANNEL: WhatsAppChannel = {
    phoneNumberId: 'phone-1',
    wabaId: null,
    accessToken: 't',
    appSecret: 's',
    verifyToken: 'v',
    displayNumber: null,
    companyId: null
};

function build(options: { enabled?: boolean; availability?: TranscriptionAvailability; media?: MediaDownload | Error }) {
    const config = { WHATSAPP_AUDIO_ENABLED: options.enabled ?? true, WHATSAPP_AUDIO_MAX_BYTES: 1000, WHATSAPP_AUDIO_MAX_SECONDS: 120 };
    const transcription = { availability: vi.fn().mockResolvedValue(options.availability ?? 'available') };
    const media: MediaDownload | Error = options.media ?? { state: 'too_large' };
    const cloud = {
        downloadMedia: media instanceof Error ? vi.fn().mockRejectedValue(media) : vi.fn().mockResolvedValue(media)
    };
    const service: WhatsAppAudioService = new WhatsAppAudioService(
        config as never,
        transcription as unknown as LlmTranscriptionPort,
        cloud as unknown as WhatsAppCloudPort
    );
    return { service, transcription, cloud };
}

describe('WhatsAppAudioService', () => {
    it('a chave desligada vale off, sem perguntar à transcrição', async () => {
        const { service, transcription } = build({ enabled: false });

        expect(await service.availability()).toBe('off');
        expect(await service.invited()).toBe(false);
        expect(transcription.availability).not.toHaveBeenCalled();
    });

    it('com a chave ligada, segue o que a instalação consegue transcrever', async () => {
        expect(await build({ availability: 'available' }).service.availability()).toBe('on');
        expect(await build({ availability: 'available' }).service.invited()).toBe(true);
        expect(await build({ availability: 'unsupported' }).service.availability()).toBe('untranscribable');
        expect(await build({ availability: 'unavailable' }).service.availability()).toBe('unavailable');
        expect(await build({ availability: 'unsupported' }).service.invited()).toBe(false);
    });

    it('baixa até o limite de bytes e lê a duração do próprio Ogg', async () => {
        const bytes: Uint8Array = syntheticVoiceNote(15, new Uint8Array([1]));
        const { service, cloud } = build({ media: { state: 'downloaded', bytes, mimeType: 'audio/ogg' } });

        expect(await service.download(CHANNEL, 'm-1')).toEqual({ state: 'ready', bytes, durationSeconds: 15 });
        expect(cloud.downloadMedia).toHaveBeenCalledWith(CHANNEL, 'm-1', 1000);
    });

    it('acima da duração máxima ou do tamanho é longo demais; sem Ogg legível é ilegível', async () => {
        const long: Uint8Array = syntheticVoiceNote(121, new Uint8Array([1]));
        expect(await build({ media: { state: 'downloaded', bytes: long, mimeType: null } }).service.download(CHANNEL, 'm')).toEqual({
            state: 'too_long'
        });
        expect(await build({ media: { state: 'too_large' } }).service.download(CHANNEL, 'm')).toEqual({ state: 'too_long' });
        expect(
            await build({ media: { state: 'downloaded', bytes: new Uint8Array([1, 2, 3]), mimeType: null } }).service.download(CHANNEL, 'm')
        ).toEqual({ state: 'unreadable' });
    });

    it('falha definitiva da Meta vira failed; transitória sobe para o job tentar de novo', async () => {
        const rejected: WhatsAppGraphError = new WhatsAppGraphError('rejected', '100', 400);
        const transient: WhatsAppGraphError = new WhatsAppGraphError('transient', 'unknown', 503);

        expect(await build({ media: rejected }).service.download(CHANNEL, 'm')).toEqual({ state: 'failed' });
        await expect(build({ media: transient }).service.download(CHANNEL, 'm')).rejects.toBe(transient);
        await expect(build({ media: new Error('x') }).service.download(CHANNEL, 'm')).rejects.toThrow('x');
    });
});
