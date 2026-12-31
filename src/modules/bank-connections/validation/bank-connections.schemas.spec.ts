import { describe, expect, it } from 'vitest';
import {
    connectionIdParamsSchema,
    connectionsOverviewSchema,
    purgeQuerySchema,
    syncRequestedPayloadSchema
} from './bank-connections.schemas';

const UUID_ONE: string = '00000000-0000-4000-8000-00000000a001';
const UUID_TWO: string = '00000000-0000-4000-8000-0000000000c1';

describe('purgeQuerySchema', () => {
    it('assume false e aceita true', () => {
        expect(purgeQuerySchema.parse({}).purgeTransactions).toBe('false');
        expect(purgeQuerySchema.parse({ purgeTransactions: 'true' }).purgeTransactions).toBe('true');
        expect(purgeQuerySchema.safeParse({ purgeTransactions: 'sim' }).success).toBe(false);
    });
});

describe('connectionIdParamsSchema', () => {
    it('aceita uuid e recusa identificador inválido', () => {
        expect(connectionIdParamsSchema.parse({ id: UUID_ONE })).toEqual({ id: UUID_ONE });
        expect(connectionIdParamsSchema.safeParse({ id: 'nao-e-uuid' }).success).toBe(false);
    });
});

describe('syncRequestedPayloadSchema', () => {
    it.each(['initial', 'daily', 'manual', 'credentials_rotated'])('aceita gatilho %s', (trigger: string) => {
        expect(syncRequestedPayloadSchema.parse({ connectionId: UUID_ONE, companyId: UUID_TWO, trigger })).toEqual({
            connectionId: UUID_ONE,
            companyId: UUID_TWO,
            trigger
        });
    });

    it.each([
        ['gatilho desconhecido', { connectionId: UUID_ONE, companyId: UUID_TWO, trigger: 'other' }],
        ['connectionId inválido', { connectionId: 'bad', companyId: UUID_TWO, trigger: 'daily' }],
        ['companyId ausente', { connectionId: UUID_ONE, trigger: 'daily' }]
    ])('recusa %s', (_label: string, payload: unknown) => {
        expect(syncRequestedPayloadSchema.safeParse(payload).success).toBe(false);
    });
});

describe('connectionsOverviewSchema', () => {
    it('mantém credentials compatível com o front publicado e aceita conexões da Malvo', () => {
        const parsed = connectionsOverviewSchema.parse({
            credentials: {
                configured: false,
                clientIdHint: null,
                status: null,
                lastVerifiedAt: null,
                updatedAt: null
            },
            connections: [
                {
                    id: UUID_ONE,
                    itemIdHint: '0000…a001',
                    connectorName: 'Nubank',
                    institutionLogoUrl: '/spending/institution-logos/sig-1',
                    status: 'revoked',
                    statusReason: 'item_owner_mismatch',
                    consentExpiresAt: null,
                    lastSyncAt: '2026-10-10T10:00:00.000Z',
                    lastSuccessAt: null,
                    syncing: false,
                    accounts: [],
                    lastRun: null
                }
            ]
        });

        expect(parsed.credentials.configured).toBe(false);
        expect(parsed.connections[0]?.statusReason).toBe('item_owner_mismatch');
    });
});
