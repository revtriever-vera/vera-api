import { describe, expect, it } from 'vitest';
import { initialStatusOf, itemStatusOf } from './inbox-item-status';
import { InboxAttachmentSummary, ItemStatusChange } from './spending-inbox.types';

function attachment(overrides: Partial<InboxAttachmentSummary> = {}): InboxAttachmentSummary {
    return { id: 'a', kind: 'pdf', readStatus: null, readReason: null, ...overrides } as unknown as InboxAttachmentSummary;
}

const NEEDS_PERMISSION: ItemStatusChange = { status: 'needs_permission', reason: 'attachments_permission_off' };

describe('initialStatusOf', () => {
    it('a confirmação do Gmail vem antes do remetente; o remetente novo espera o aceite', () => {
        expect(initialStatusOf('new', '740123456')).toBe('forwarding_confirmation');
        expect(initialStatusOf('new', null)).toBe('new_sender');
        expect(initialStatusOf('known', null)).toBe('received');
    });
});

describe('itemStatusOf', () => {
    it('um anexo pronto basta para o item ficar pronto, mesmo com outro esperando permissão', () => {
        expect(itemStatusOf([attachment({ readStatus: 'ready' }), attachment()], NEEDS_PERMISSION, 0)).toEqual({
            status: 'ready',
            reason: null
        });
    });

    it('sem nada pronto, vale o que barrou o modelo; sem bloqueio, o primeiro motivo', () => {
        const locked: InboxAttachmentSummary = attachment({ readStatus: 'unreadable', readReason: 'password_protected' });
        expect(itemStatusOf([locked, attachment()], NEEDS_PERMISSION, 0)).toEqual(NEEDS_PERMISSION);
        expect(itemStatusOf([locked], null, 0)).toEqual({ status: 'unreadable', reason: 'password_protected' });
        expect(itemStatusOf([attachment({ readStatus: 'unreadable', readReason: 'other' })], null, 0)).toEqual({
            status: 'unreadable',
            reason: 'unreadable'
        });
    });

    it('sem anexo guardado, é vazio, ou sem suporte quando só vieram arquivos que a Vera não lê', () => {
        expect(itemStatusOf([], null, 0)).toEqual({ status: 'unreadable', reason: 'empty' });
        expect(itemStatusOf([], null, 2)).toEqual({ status: 'unreadable', reason: 'unsupported' });
    });
});
