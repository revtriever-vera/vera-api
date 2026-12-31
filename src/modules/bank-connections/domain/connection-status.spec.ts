import { describe, expect, it } from 'vitest';
import { isInProgressItemStatus, OWNER_MISMATCH_REVOKED, REVOKED, statusOfItem } from './connection-status';

describe('statusOfItem', () => {
    it.each([
        ['UPDATED', 'active', null],
        ['CREATING', 'active', null],
        ['UPDATING', 'active', null],
        ['LOGIN_IN_PROGRESS', 'active', null],
        ['LOGIN_ERROR', 'needs_attention', 'login_error'],
        ['OUTDATED', 'needs_attention', 'outdated'],
        ['WAITING_USER_INPUT', 'needs_attention', 'waiting_user_input'],
        ['WAITING_USER_ACTION', 'needs_attention', 'waiting_user_action'],
        ['SOMETHING_NEW', 'active', null],
        ['constructor', 'active', null]
    ])('mapeia o status %s da Malvo para %s', (itemStatus, status, statusReason) => {
        expect(statusOfItem(itemStatus)).toEqual({ status, statusReason });
    });

    it('identifica os estados transitivos que ainda não concluem a importação', () => {
        expect(isInProgressItemStatus('CREATING')).toBe(true);
        expect(isInProgressItemStatus('UPDATING')).toBe(true);
        expect(isInProgressItemStatus('LOGIN_IN_PROGRESS')).toBe(true);
        expect(isInProgressItemStatus('UPDATED')).toBe(false);
        expect(isInProgressItemStatus('LOGIN_ERROR')).toBe(false);
        expect(isInProgressItemStatus('OUTDATED')).toBe(false);
    });

    it('expõe os estados revogados', () => {
        expect(REVOKED).toEqual({ status: 'revoked', statusReason: 'item_not_found' });
        expect(OWNER_MISMATCH_REVOKED).toEqual({ status: 'revoked', statusReason: 'item_owner_mismatch' });
    });
});
