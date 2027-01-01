import { describe, expect, it } from 'vitest';
import {
    authorizationOutcomeOf,
    canAdvanceSyncWatermark,
    EXPIRED,
    isAuthorizationExpired,
    isConsentExpired,
    isInProgressItemStatus,
    matchesExternalItem,
    needsReauthorization,
    nextAuthorizationRequestedAt,
    OWNER_MISMATCH_REVOKED,
    REVOKED,
    sameExternalItemId,
    sameTimestamp,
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
        ['UPDATED', 'SUCCESS', false, 'authorized'],
        ['UPDATING', 'ACCOUNTS_IN_PROGRESS', false, 'awaiting'],
        ['UPDATING', 'TRANSACTIONS_IN_PROGRESS', false, 'awaiting'],
        ['UPDATING', 'ACCOUNTS_IN_PROGRESS', true, 'authorized'],
        ['UPDATING', 'TRANSACTIONS_IN_PROGRESS', true, 'authorized'],
        ['UPDATING', 'MERGING', true, 'authorized'],
        ['UPDATING', 'LOGIN_IN_PROGRESS', true, 'awaiting'],
        ['UPDATING', null, true, 'awaiting'],
        ['CREATING', 'CREATED', true, 'awaiting'],
        ['LOGIN_IN_PROGRESS', 'USER_AUTHORIZATION_PENDING', false, 'awaiting'],
        ['WAITING_USER_INPUT', 'WAITING_USER_INPUT', false, 'awaiting'],
        ['WAITING_USER_ACTION', null, false, 'awaiting'],
        ['LOGIN_ERROR', 'INVALID_CREDENTIALS', false, 'failed'],
        ['OUTDATED', 'USER_AUTHORIZATION_REVOKED', false, 'failed']
    ])('classifica o desfecho da autorização para %s / %s (final=%s) como %s', (itemStatus, executionStatus, finalCheck, expected) => {
        expect(authorizationOutcomeOf(itemStatus, executionStatus, finalCheck)).toBe(expected);
    });

    it('controla versão, prazo de 60 minutos e elegibilidade para renovação', () => {
        const now: Date = new Date('2026-12-31T12:00:00.000Z');
        const withinLimit: Date = new Date('2026-12-31T11:00:00.000Z');
        const overdue: Date = new Date('2026-12-31T10:59:59.000Z');

        expect(sameTimestamp(null, null)).toBe(true);
        expect(sameTimestamp(now, null)).toBe(false);
        expect(sameTimestamp(now, new Date(now.getTime()))).toBe(true);
        expect(sameTimestamp(now, overdue)).toBe(false);

        expect(nextAuthorizationRequestedAt(null, now).getTime()).toBe(now.getTime());
        expect(nextAuthorizationRequestedAt(now, now).getTime()).toBe(now.getTime() + 1);
        expect(nextAuthorizationRequestedAt(overdue, now).getTime()).toBe(now.getTime());

        expect(
            isAuthorizationExpired({ status: 'awaiting_authorization', authorizationRequestedAt: withinLimit, createdAt: withinLimit }, now)
        ).toBe(false);
        expect(isAuthorizationExpired({ status: 'awaiting_authorization', authorizationRequestedAt: overdue, createdAt: now }, now)).toBe(
            true
        );
        expect(isAuthorizationExpired({ status: 'awaiting_authorization', authorizationRequestedAt: null, createdAt: overdue }, now)).toBe(
            true
        );
        expect(isAuthorizationExpired({ status: 'active', authorizationRequestedAt: overdue, createdAt: overdue }, now)).toBe(false);

        expect(isConsentExpired(null, now)).toBe(false);
        expect(isConsentExpired(new Date('2027-01-01T00:00:00.000Z'), now)).toBe(false);
        expect(isConsentExpired(now, now)).toBe(true);

        expect(needsReauthorization({ status: 'active', consentExpiresAt: new Date('2027-01-01T00:00:00.000Z') }, now)).toBe(false);
        expect(needsReauthorization({ status: 'active', consentExpiresAt: null }, now)).toBe(false);
        expect(needsReauthorization({ status: 'active', consentExpiresAt: overdue }, now)).toBe(true);
        expect(needsReauthorization({ status: 'needs_attention', consentExpiresAt: new Date('2027-01-01T00:00:00.000Z') }, now)).toBe(true);
        expect(needsReauthorization({ status: 'expired', consentExpiresAt: null }, now)).toBe(true);
        expect(needsReauthorization({ status: 'awaiting_authorization', consentExpiresAt: null }, now)).toBe(true);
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

    it('compara id do Item da conexão sem diferenciar maiúsculas e rejeita conexão nula ou sem Item', () => {
        const itemId: string = '00000000-0000-4000-8000-00000000a001';
        expect(sameExternalItemId(itemId, itemId.toUpperCase())).toBe(true);
        expect(sameExternalItemId(itemId, '00000000-0000-4000-8000-00000000a002')).toBe(false);
        expect(matchesExternalItem(null, itemId)).toBe(false);
        expect(matchesExternalItem({ externalItemId: null } as never, itemId)).toBe(false);
        expect(matchesExternalItem({ externalItemId: '00000000-0000-4000-8000-00000000a002' } as never, itemId)).toBe(false);
        expect(matchesExternalItem({ externalItemId: itemId.toUpperCase() } as never, itemId)).toBe(true);
    });
});
