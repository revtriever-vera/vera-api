import { describe, expect, it, vi } from 'vitest';
import { TooManyAttemptsError } from '../../../core/throttle/throttle.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { ModelConfirmationRequiredError } from '../../statement-import/services/statement-file-intake.service';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxAttachment, InboxItem } from '../domain/spending-inbox.types';
import { InboxFileReader } from './inbox-file-reader.service';
import { InboxItemReading } from './inbox-item-reading.service';
import { InboxModelGate } from './inbox-model-gate.service';
import { InboxModelReader } from './inbox-model-reader.service';
import { SpendingInboxLogService } from './spending-inbox-log.service';
import { SpendingInboxMetricsService } from './spending-inbox-metrics.service';

const NOW: Date = new Date('2026-11-28T12:00:00.000Z');
const ITEM = { id: 'item-1', status: 'received', attachmentsDiscarded: 0 } as unknown as InboxItem;

function attachment(overrides: Partial<InboxAttachment> = {}): InboxAttachment {
    return { id: 'a', kind: 'pdf', readStatus: null, readReason: null, ...overrides } as unknown as InboxAttachment;
}

interface Options {
    readonly attachments?: InboxAttachment[];
    readonly pendingModel?: boolean;
    readonly refusal?: string | null;
}

function build(options: Options = {}) {
    const items = {
        attachmentsOf: vi.fn().mockResolvedValue(options.attachments ?? [attachment()]),
        changeStatus: vi
            .fn()
            .mockImplementation((_id: string, change: { status: string; reason: string | null }) =>
                Promise.resolve({ ...ITEM, status: change.status, statusReason: change.reason })
            )
    };
    const files = { read: vi.fn().mockResolvedValue(0), hasPending: vi.fn().mockResolvedValue(false) };
    const gate = { refusal: vi.fn().mockResolvedValue(options.refusal ?? null) };
    const models = { hasPending: vi.fn().mockResolvedValue(options.pendingModel ?? true), read: vi.fn().mockResolvedValue(null) };
    const logs = { modelRead: vi.fn(), itemSettled: vi.fn() };
    const metrics = { modelRead: vi.fn(), itemSettled: vi.fn() };
    const reading = new InboxItemReading(
        items as unknown as InboxItemDomain,
        files as unknown as InboxFileReader,
        gate as unknown as InboxModelGate,
        models as unknown as InboxModelReader,
        logs as unknown as SpendingInboxLogService,
        metrics as unknown as SpendingInboxMetricsService
    );
    return { reading, items, files, gate, models, logs, metrics };
}

describe('InboxItemReading', () => {
    it('na chegada, lê o OFX direto e, sem PDF nem imagem, fecha o item sem perguntar ao portão do modelo', async () => {
        const built = build({ attachments: [attachment({ kind: 'ofx', readStatus: 'ready' })], pendingModel: false });

        const settled: InboxItem = await built.reading.onArrival(ITEM, NOW);

        expect(built.files.read).toHaveBeenCalledWith(ITEM, NOW);
        expect(built.gate.refusal).not.toHaveBeenCalled();
        expect(settled.status).toBe('ready');
        expect(built.metrics.itemSettled).toHaveBeenCalledWith('arrival', 'ready', null);
        expect(built.metrics.modelRead).not.toHaveBeenCalled();
    });

    it('na chegada, sem a permissão de envio ao modelo, o item precisa de permissão e nada vai ao modelo', async () => {
        const built = build({ refusal: 'ai_consent_missing' });

        const settled: InboxItem = await built.reading.onArrival(ITEM, NOW);

        expect(built.models.read).not.toHaveBeenCalled();
        expect([settled.status, settled.statusReason]).toEqual(['needs_permission', 'ai_consent_missing']);
        expect(built.metrics.modelRead).toHaveBeenCalledWith('arrival', 'needs_permission', 'ai_consent_missing');
    });

    it('na chegada, a cota estourada deixa o item no limite sem propagar; no toque da pessoa, propaga', async () => {
        const arrival = build();
        arrival.models.read.mockRejectedValueOnce(new CapReachedError('ai', null, 'free'));
        const capped: InboxItem = await arrival.reading.onArrival(ITEM, NOW);
        expect([capped.status, capped.statusReason]).toEqual(['cap_reached', 'monthly_cap']);

        const person = build();
        person.models.read.mockRejectedValueOnce(new TooManyAttemptsError());
        await expect(person.reading.byPerson(ITEM, NOW)).rejects.toBeInstanceOf(TooManyAttemptsError);
        expect(person.items.changeStatus).toHaveBeenCalledWith(
            'item-1',
            { status: 'cap_reached', reason: 'hourly_limit' },
            expect.any(Array),
            NOW
        );
    });

    it.each([
        { method: 'onArrival', trigger: 'arrival' },
        { method: 'byPerson', trigger: 'person' }
    ] as const)('assenta a revogação durante a leitura sem propagar o 428 em $trigger', async ({ method, trigger }) => {
        const built = build({ attachments: [attachment({ readStatus: 'ready' }), attachment({ id: 'b' })] });
        built.models.read.mockRejectedValueOnce(new ModelConfirmationRequiredError());

        await expect(built.reading[method](ITEM, NOW)).resolves.toMatchObject({
            status: 'needs_permission',
            statusReason: 'ai_consent_missing'
        });

        expect(built.models.read).toHaveBeenCalledTimes(1);
        expect(built.items.changeStatus).toHaveBeenCalledTimes(1);
        expect(built.metrics.modelRead).toHaveBeenCalledWith(trigger, 'needs_permission', 'ai_consent_missing');
    });

    it('um erro que não é de limite sobe sem mudar o item', async () => {
        const built = build();
        built.models.read.mockRejectedValueOnce(new Error('boom'));

        await expect(built.reading.onArrival(ITEM, NOW)).rejects.toThrow('boom');
        expect(built.items.changeStatus).not.toHaveBeenCalled();
    });

    it('sem anexo guardado, o item fica vazio', async () => {
        const built = build({ attachments: [], pendingModel: false });

        const settled: InboxItem = await built.reading.onArrival(ITEM, NOW);

        expect([settled.status, settled.statusReason]).toEqual(['unreadable', 'empty']);
    });

    it('há o que ler quando falta o arquivo ou o modelo', async () => {
        const built = build({ pendingModel: false });
        await expect(built.reading.hasAnythingToRead('item-1')).resolves.toBe(false);
        built.files.hasPending.mockResolvedValueOnce(true);
        await expect(built.reading.hasAnythingToRead('item-1')).resolves.toBe(true);
    });
});
