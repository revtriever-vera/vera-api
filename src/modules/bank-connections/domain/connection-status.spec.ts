import { describe, expect, it } from 'vitest';
import {
    authorizationOutcomeOf,
    canAdvanceSyncWatermark,
    EXPIRED,
    isInProgressItemStatus,
    OWNER_MISMATCH_REVOKED,
    REVOKED,
    statusOfItem
} from './connection-status';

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

    it('expõe os estados revogados e expirado', () => {
        expect(REVOKED).toEqual({ status: 'revoked', statusReason: 'item_not_found' });
        expect(OWNER_MISMATCH_REVOKED).toEqual({ status: 'revoked', statusReason: 'item_owner_mismatch' });
        expect(EXPIRED).toEqual({ status: 'expired', statusReason: 'authorization_expired' });
    });

    it.each([
        ['UPDATED', 'authorized'],
        ['UPDATING', 'awaiting'],
        ['CREATING', 'awaiting'],
        ['LOGIN_IN_PROGRESS', 'awaiting'],
        ['WAITING_USER_INPUT', 'awaiting'],
        ['WAITING_USER_ACTION', 'awaiting'],
        ['LOGIN_ERROR', 'failed'],
        ['OUTDATED', 'failed']
    ])('classifica o desfecho da autorização para %s como %s', (itemStatus, expected) => {
        expect(authorizationOutcomeOf(itemStatus)).toBe(expected);
    });

    it('só permite avançar a data de corte em UPDATED com executionStatus SUCCESS', () => {
        expect(canAdvanceSyncWatermark('UPDATED', 'SUCCESS')).toBe(true);
        expect(canAdvanceSyncWatermark('UPDATED', null)).toBe(false);
        expect(canAdvanceSyncWatermark('UPDATED', 'PARTIAL_SUCCESS')).toBe(false);
        expect(canAdvanceSyncWatermark('UPDATED', 'ERROR')).toBe(false);
        expect(canAdvanceSyncWatermark('OUTDATED', 'SUCCESS')).toBe(false);
        expect(canAdvanceSyncWatermark('LOGIN_ERROR', 'ERROR')).toBe(false);
        expect(canAdvanceSyncWatermark('WAITING_USER_INPUT', 'ERROR')).toBe(false);
        expect(canAdvanceSyncWatermark('WAITING_USER_ACTION', 'ERROR')).toBe(false);
        expect(canAdvanceSyncWatermark('ERROR', null)).toBe(false);
    });
});
