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
        ['UPDATED', 'SUCCESS', 'authorized'],
        ['UPDATED', null, 'authorized'],
        ['UPDATING', 'ACCOUNTS_IN_PROGRESS', 'authorized'],
        ['UPDATING', 'TRANSACTIONS_IN_PROGRESS', 'authorized'],
        ['UPDATING', 'MERGING', 'authorized'],
        ['UPDATING', 'LOGIN_IN_PROGRESS', 'awaiting'],
        ['UPDATING', null, 'awaiting'],
        ['CREATING', 'CREATED', 'awaiting'],
        ['LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING', 'awaiting'],
        ['WAITING_USER_INPUT', 'WAITING_USER_INPUT', 'awaiting'],
        ['WAITING_USER_ACTION', null, 'awaiting'],
        ['LOGIN_ERROR', 'INVALID_CREDENTIALS', 'failed'],
        ['OUTDATED', 'USER_AUTHORIZATION_REVOKED', 'failed']
    ])('classifica o desfecho da autorização para %s / %s como %s', (itemStatus, executionStatus, expected) => {
        expect(authorizationOutcomeOf(itemStatus, executionStatus)).toBe(expected);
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
