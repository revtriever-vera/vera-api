import { describe, expect, it, vi } from 'vitest';
import { AppContext } from '../../../core/context/app-context.port';
import { TooManyAttemptsError } from '../../../core/throttle/throttle.service';
import { CapReachedError } from '../../../core/usage/usage.errors';
import { InboxItemDomain } from '../domain/inbox-item.domain';
import { InboxSettingsDomain } from '../domain/inbox-settings.domain';
import { InboxItem } from '../domain/spending-inbox.types';
import { InboxModelGate } from '../services/inbox-model-gate.service';
import { InboxModelReader } from '../services/inbox-model-reader.service';
import { InboxViewMapper } from '../services/inbox-view.mapper';
import { SpendingInboxLogService } from '../services/spending-inbox-log.service';
import { SpendingInboxMetricsService } from '../services/spending-inbox-metrics.service';
import { InboxItemsApplication } from './inbox-items.application';

const FUTURE: Date = new Date(Date.now() + 86_400_000);

function itemOf(overrides: Partial<InboxItem> = {}): InboxItem {
    return { id: 'item-1', status: 'received', senderStatus: 'known', expiresAt: FUTURE, ...overrides } as unknown as InboxItem;
}

function build(item: InboxItem | null, refusal: string | null = null) {
    const items = {
        findById: vi.fn().mockResolvedValue(item),
        changeStatus: vi
            .fn()
            .mockImplementation((_id: string, change: { status: string }) => Promise.resolve({ ...item, status: change.status })),
        withAttachments: vi.fn().mockImplementation((found: InboxItem) => Promise.resolve({ item: found, attachments: [] }))
    };
    const gate = { refusalFor: vi.fn().mockResolvedValue(refusal) };
    const reader = {
        hasModelAttachments: vi.fn().mockResolvedValue(true),
        read: vi.fn().mockResolvedValue({ status: 'ready', reason: null })
    };
    const settings = { current: vi.fn().mockResolvedValue(null), save: vi.fn() };
    const context = { getOrNull: vi.fn().mockReturnValue({ userId: 'user-1' }) };
    const mapper = { item: vi.fn().mockImplementation((entry: { item: InboxItem }) => ({ status: entry.item.status })), settings: vi.fn() };
    const logs = { readSkipped: vi.fn(), modelRead: vi.fn(), settingsChanged: vi.fn() };
    const metrics = { modelRead: vi.fn() };
    const application = new InboxItemsApplication(
        items as unknown as InboxItemDomain,
        settings as unknown as InboxSettingsDomain,
        gate as unknown as InboxModelGate,
        reader as unknown as InboxModelReader,
        context as unknown as AppContext,
        mapper as unknown as InboxViewMapper,
        logs as unknown as SpendingInboxLogService,
        metrics as unknown as SpendingInboxMetricsService
    );
    return { application, items, gate, reader, settings, logs, metrics };
}

describe('InboxItemsApplication, leitura pelo modelo', () => {
    it('na chegada, sem a permissão, o item fica precisando de permissão e nada vai ao modelo', async () => {
        const { application, items, reader, metrics } = build(itemOf(), 'attachments_permission_off');

        await application.readOnArrival('item-1');

        expect(reader.read).not.toHaveBeenCalled();
        expect(items.changeStatus).toHaveBeenCalledWith(
            'item-1',
            { status: 'needs_permission', reason: 'attachments_permission_off' },
            expect.any(Array),
            expect.any(Date)
        );
        expect(metrics.modelRead).toHaveBeenCalledWith('arrival', 'needs_permission', 'attachments_permission_off');
    });

    it('na chegada, pula o que já foi tratado, o remetente novo, o vencido e o item sem PDF nem imagem', async () => {
        const cases: [InboxItem | null, string][] = [
            [null, 'missing'],
            [itemOf({ expiresAt: new Date(Date.now() - 1000) }), 'missing'],
            [itemOf({ status: 'ready' }), 'already_handled'],
            [itemOf({ senderStatus: 'new' }), 'new_sender']
        ];
        for (const [item, reason] of cases) {
            const { application, reader, logs } = build(item);
            await application.readOnArrival('item-1');
            expect(reader.read).not.toHaveBeenCalled();
            expect(logs.readSkipped).toHaveBeenCalledWith('item-1', reason);
        }
        const noFile = build(itemOf());
        noFile.reader.hasModelAttachments.mockResolvedValue(false);
        await noFile.application.readOnArrival('item-1');
        expect(noFile.logs.readSkipped).toHaveBeenCalledWith('item-1', 'no_model_attachment');
    });

    it('na chegada, a cota estourada deixa o item no limite sem erro; o limite por hora tem o seu motivo', async () => {
        const monthly = build(itemOf());
        monthly.reader.read.mockRejectedValue(new CapReachedError('ai', null, 'free'));
        await expect(monthly.application.readOnArrival('item-1')).resolves.toBeUndefined();
        expect(monthly.items.changeStatus.mock.calls[0]?.[1]).toEqual({ status: 'cap_reached', reason: 'monthly_cap' });

        const hourly = build(itemOf());
        hourly.reader.read.mockRejectedValue(new TooManyAttemptsError());
        await hourly.application.readOnArrival('item-1');
        expect(hourly.items.changeStatus.mock.calls[0]?.[1]).toEqual({ status: 'cap_reached', reason: 'hourly_limit' });
    });

    it('outro erro na chegada sobe, para a fila tentar de novo', async () => {
        const { application, reader, items } = build(itemOf());
        reader.read.mockRejectedValue(new Error('database down'));

        await expect(application.readOnArrival('item-1')).rejects.toThrow('database down');
        expect(items.changeStatus).not.toHaveBeenCalled();
    });

    it('o toque da pessoa lê sem perguntar a permissão da conta, e com a cota estourada responde o 429', async () => {
        const ok = build(itemOf({ status: 'needs_permission' }));
        await expect(ok.application.read('item-1')).resolves.toEqual({ status: 'ready' });
        expect(ok.gate.refusalFor).not.toHaveBeenCalled();

        const capped = build(itemOf({ status: 'needs_permission' }));
        capped.reader.read.mockRejectedValue(new CapReachedError('ai', null, 'free'));
        await expect(capped.application.read('item-1')).rejects.toBeInstanceOf(CapReachedError);
        expect(capped.items.changeStatus.mock.calls[0]?.[1]).toEqual({ status: 'cap_reached', reason: 'monthly_cap' });
    });

    it('o toque recusa o item que não existe, o de remetente novo e o que não tem PDF nem imagem; o pronto volta sem nova leitura', async () => {
        await expect(build(null).application.read('item-1')).rejects.toMatchObject({ code: 'inbox.item_not_found' });
        await expect(build(itemOf({ senderStatus: 'new' })).application.read('item-1')).rejects.toMatchObject({
            code: 'inbox.sender_not_accepted'
        });
        const noFile = build(itemOf());
        noFile.reader.hasModelAttachments.mockResolvedValue(false);
        await expect(noFile.application.read('item-1')).rejects.toMatchObject({ code: 'inbox.nothing_to_read' });
        const ready = build(itemOf({ status: 'ready' }));
        await expect(ready.application.read('item-1')).resolves.toEqual({ status: 'ready' });
        expect(ready.reader.read).not.toHaveBeenCalled();
    });

    it('grava a permissão com quem mudou', async () => {
        const { application, settings, logs } = build(null);
        settings.save.mockResolvedValue({ readAttachmentsWithModel: true });

        await application.updateSettings(true);

        expect(settings.save).toHaveBeenCalledWith(expect.objectContaining({ readAttachmentsWithModel: true, updatedByUserId: 'user-1' }));
        expect(logs.settingsChanged).toHaveBeenCalledWith(true);
    });
});
