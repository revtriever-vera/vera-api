export const ZDR_REFUSAL = {
    statusCode: 400,
    type: 'no_zdr_providers_available',
    error: 'No ZDR providers available for model: vendor/model.'
};

export const TRAINING_REFUSAL = {
    statusCode: 400,
    type: 'invalid_request_error',
    error: 'No providers that disallow prompt training available for model: vendor/model. Providers considered: vendor.'
};

export const GATEWAY_REFUSALS = [
    ZDR_REFUSAL,
    { statusCode: 503, error: { type: 'invalid_request_error', code: 'no_zdr_providers_available', message: 'Unavailable' } },
    TRAINING_REFUSAL
];
