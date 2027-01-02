import { describe, expect, it } from 'vitest';
import { TRAINING_REFUSAL, ZDR_REFUSAL } from '../../../../test/support/gateway-refusals';
import { fieldValueOf, ProviderCallError, providerCallErrorOf } from './provider-failures';

describe('providerCallErrorOf', () => {
    it.each([408, 429, 500, 503])('repete em %s', (status: number) => {
        expect(providerCallErrorOf({ statusCode: status }, false).retryable).toBe(true);
    });

    it.each([400, 401, 404, 422])('não repete em %s', (status: number) => {
        expect(providerCallErrorOf({ statusCode: status }, false).retryable).toBe(false);
    });

    it.each([
        { statusCode: 400, response: ZDR_REFUSAL },
        { statusCode: 400, response: TRAINING_REFUSAL },
        TRAINING_REFUSAL,
        { statusCode: 400, data: TRAINING_REFUSAL },
        { cause: { statusCode: 400, responseBody: JSON.stringify(TRAINING_REFUSAL) } },
        { name: 'GatewayInvalidRequestError', cause: { statusCode: 400 }, message: TRAINING_REFUSAL.error },
        { statusCode: 400, data: { error: { type: 'invalid_request_error', message: TRAINING_REFUSAL.error } } },
        { statusCode: 503, data: { code: 'no_zdr_providers_available' } },
        { statusCode: 400, response: { error: { type: 'no_zdr_providers_available' } } },
        { statusCode: 429, cause: { responseBody: '{"error":{"code":"no_zdr_providers_available"}}' } },
        { statusCode: 500, message: 'Gateway error: no_zdr_providers_available' }
    ])('a recusa de privacidade prevalece sobre o status e o timeout (caso %#)', (source) => {
        const error = providerCallErrorOf(source, true);
        expect(error).toMatchObject({ retryable: false, logReason: 'no_zdr_providers_available', refusedRequest: false });
    });

    it('repete erro de rede e timeout', () => {
        expect(providerCallErrorOf({ message: 'fetch failed' }, false).retryable).toBe(true);
        expect(providerCallErrorOf({ cause: { code: 'ECONNRESET' } }, false).retryable).toBe(true);
        const timeout: ProviderCallError = providerCallErrorOf(new Error('abort'), true);
        expect(timeout.retryable).toBe(true);
        expect(timeout.timedOut).toBe(true);
    });

    it('distingue pedido recusado de falha de rede sem registrar o conteúdo da resposta', () => {
        expect(providerCallErrorOf({ ...TRAINING_REFUSAL, error: 'Invalid model' }, false).logReason).toBe('request_rejected');
        const refusal = { name: 'GatewayInvalidRequestError', message: 'private detail', cause: { statusCode: 400 } };
        expect(providerCallErrorOf(refusal, false)).toMatchObject({ logReason: 'request_rejected', retryable: false });
        expect(providerCallErrorOf({ message: 'fetch failed' }, false).logReason).toBe('unreachable');
    });

    it('lê o status da causa e devolve o erro que já é nosso', () => {
        expect(providerCallErrorOf({ cause: { statusCode: 502 } }, false).status).toBe(502);
        const own: ProviderCallError = new ProviderCallError(400, 'x', false);
        expect(providerCallErrorOf(own, true)).toBe(own);
        expect(own.refusedRequest).toBe(true);
    });

    it('a falha de autenticação do gateway, que vem sem status, vale 401', () => {
        const error: ProviderCallError = providerCallErrorOf({ name: 'GatewayAuthenticationError' }, false);

        expect(error.status).toBe(401);
        expect(error.retryable).toBe(false);
        expect(error.probeReason).toBe('unauthorized');
    });

    it('mapeia o motivo do teste de credencial', () => {
        expect(providerCallErrorOf({ statusCode: 401 }, false).probeReason).toBe('unauthorized');
        expect(providerCallErrorOf({ statusCode: 403 }, false).probeReason).toBe('unauthorized');
        expect(providerCallErrorOf({ statusCode: 404 }, false).probeReason).toBe('model_not_found');
        expect(providerCallErrorOf({ statusCode: 500 }, false).probeReason).toBe('unreachable');
        expect(providerCallErrorOf({ message: 'fetch failed' }, false).probeReason).toBe('unreachable');
        expect(providerCallErrorOf(null, true).probeReason).toBe('timeout');
        expect(providerCallErrorOf({ name: 'AI_JSONParseError' }, false).probeReason).toBe('invalid_response');
    });

    it('usa o nome do erro como detalhe e lê campos aninhados', () => {
        expect(providerCallErrorOf({ name: 'Boom', statusCode: 500 }, false).detail).toBe('Boom');
        expect(providerCallErrorOf(5, false).detail).toBe('no detail');
        expect(fieldValueOf({ a: { b: 1 } }, ['a', 'b'])).toBe(1);
        expect(fieldValueOf(null, ['a'])).toBeUndefined();
    });
});
