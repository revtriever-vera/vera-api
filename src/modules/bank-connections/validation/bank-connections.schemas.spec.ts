import { describe, expect, it } from 'vitest';
import {
    authorizationCheckPayloadSchema,
    connectionAuthorizationResponseSchema,
    connectionIdParamsSchema,
    connectionsOverviewSchema,
    institutionsListSchema,
    itemDeletionPayloadSchema,
    malvoWebhookBodySchema,
    malvoWebhookJobPayloadSchema,
    purgeQuerySchema,
    startConnectionSchema,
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
    it.each(['initial', 'daily', 'manual', 'webhook', 'credentials_rotated'])('aceita gatilho %s', (trigger: string) => {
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
    it('mantém credentials compatível com o front publicado e aceita estados awaiting_authorization e expired', () => {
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
                    status: 'awaiting_authorization',
                    statusReason: null,
                    consentExpiresAt: null,
                    lastSyncAt: '2026-10-10T10:00:00.000Z',
                    lastSuccessAt: null,
                    syncing: false,
                    accounts: [],
                    lastRun: null
                },
                {
                    id: UUID_TWO,
                    itemIdHint: '…',
                    connectorName: 'Itaú',
                    institutionLogoUrl: null,
                    status: 'expired',
                    statusReason: 'authorization_expired',
                    consentExpiresAt: null,
                    lastSyncAt: null,
                    lastSuccessAt: null,
                    syncing: false,
                    accounts: [],
                    lastRun: null
                }
            ]
        });

        expect(parsed.credentials.configured).toBe(false);
        expect(parsed.connections.map((entry) => entry.status)).toEqual(['awaiting_authorization', 'expired']);
    });
});

describe('novos schemas de instituições, autorização e verificação', () => {
    it('valida startConnectionSchema, institutionsListSchema, authorizationCheckPayloadSchema e resposta de autorização', () => {
        expect(startConnectionSchema.parse({ connectorId: 612, cpf: '529.982.247-25' })).toEqual({
            connectorId: 612,
            cpf: '529.982.247-25'
        });
        expect(startConnectionSchema.safeParse({ connectorId: 0, cpf: '52998224725' }).success).toBe(false);
        expect(startConnectionSchema.safeParse({ itemIds: [UUID_ONE] }).success).toBe(false);

        const list = institutionsListSchema.parse({
            institutions: [{ id: 612, name: 'Nubank', logoUrl: '/spending/institution-logos/a.b', availability: 'online' }]
        });
        expect(list.institutions).toHaveLength(1);

        const requestedAt: string = '2026-12-31T10:00:00.000Z';
        expect(
            authorizationCheckPayloadSchema.parse({
                connectionId: UUID_ONE,
                companyId: UUID_TWO,
                authorizationRequestedAt: requestedAt,
                stepMinutes: 60,
                final: true
            })
        ).toEqual({
            connectionId: UUID_ONE,
            companyId: UUID_TWO,
            authorizationRequestedAt: requestedAt,
            stepMinutes: 60,
            final: true
        });
        expect(
            authorizationCheckPayloadSchema.safeParse({ connectionId: UUID_ONE, companyId: UUID_TWO, stepMinutes: 60, final: true }).success
        ).toBe(false);
        expect(
            authorizationCheckPayloadSchema.safeParse({
                connectionId: 'bad',
                companyId: UUID_TWO,
                authorizationRequestedAt: requestedAt,
                stepMinutes: 2,
                final: false
            }).success
        ).toBe(false);

        const response = connectionAuthorizationResponseSchema.parse({
            connection: {
                id: UUID_ONE,
                itemIdHint: '0000…a001',
                connectorName: 'Nubank',
                institutionLogoUrl: null,
                status: 'awaiting_authorization',
                statusReason: null,
                consentExpiresAt: null,
                lastSyncAt: null,
                lastSuccessAt: null,
                syncing: false,
                accounts: [],
                lastRun: null
            },
            authorizationUrl: null
        });
        expect(response.authorizationUrl).toBeNull();
    });

    it('valida os envelopes HTTP e de fila dos avisos da Malvo', () => {
        expect(
            malvoWebhookBodySchema.parse({
                event: 'item/created',
                eventId: 'evt_1',
                link: 'https://a.test/?x=1&y=2'
            })
        ).toEqual({ event: 'item/created', eventId: 'evt_1' });
        expect(
            malvoWebhookBodySchema.parse({
                event: 'item/updated',
                eventId: 'evt-2',
                itemId: UUID_ONE,
                clientUserId: UUID_TWO
            })
        ).toEqual({ event: 'item/updated', eventId: 'evt-2', itemId: UUID_ONE });
        expect(malvoWebhookBodySchema.safeParse({ event: 'item/updated' }).success).toBe(false);
        expect(malvoWebhookBodySchema.safeParse({ eventId: 'evt-1' }).success).toBe(false);

        for (const event of ['item/created', 'item/updated', 'item/error', 'item/deleted'] as const) {
            expect(malvoWebhookJobPayloadSchema.parse({ event, eventId: 'evt-1', itemId: UUID_ONE })).toEqual({
                event,
                eventId: 'evt-1',
                itemId: UUID_ONE
            });
        }
        expect(malvoWebhookJobPayloadSchema.safeParse({ event: 'transactions/created', eventId: 'evt-1', itemId: UUID_ONE }).success).toBe(
            false
        );
        expect(malvoWebhookJobPayloadSchema.safeParse({ event: 'item/created', eventId: 'evt-1' }).success).toBe(false);
        expect(itemDeletionPayloadSchema.parse({ pendingId: UUID_ONE })).toEqual({ pendingId: UUID_ONE });
        expect(itemDeletionPayloadSchema.safeParse({ pendingId: 'bad' }).success).toBe(false);
    });
});
