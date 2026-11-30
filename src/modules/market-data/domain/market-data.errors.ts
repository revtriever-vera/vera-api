import { AppError } from '../../../shared/errors/app.error';
import { FAILURE_REASONS, FAILURE_STAGES, FailureReason, FailureStage } from './market-data.types';

export class ExchangeRateUnavailableError extends AppError {
    public constructor(currency: string) {
        super({
            code: 'market-data.exchange_rate_unavailable',
            status: 404,
            detail: 'No exchange rate is available for the currency.',
            meta: { currency }
        });
    }
}

export class ProviderError extends Error {
    public readonly stage: FailureStage;
    public readonly reason: FailureReason;
    public readonly providerMessage: string | null;

    public constructor(stage: FailureStage, reason: FailureReason, providerMessage: string | null = null) {
        super(reason);
        this.name = 'ProviderError';
        this.stage = stage;
        this.reason = reason;
        this.providerMessage = providerMessage;
    }

    public static unreachable(): ProviderError {
        return new ProviderError(FAILURE_STAGES.request, FAILURE_REASONS.unreachable);
    }

    public static formatInvalid(): ProviderError {
        return new ProviderError(FAILURE_STAGES.parse, FAILURE_REASONS.formatInvalid);
    }

    public static ofStatus(status: number, providerMessage: string | null = null): ProviderError {
        if (status === 429) {
            return new ProviderError(FAILURE_STAGES.request, FAILURE_REASONS.rateLimited, providerMessage);
        }
        if (status === 404) {
            return new ProviderError(FAILURE_STAGES.notFound, FAILURE_REASONS.symbolUnknown, providerMessage);
        }
        return new ProviderError(
            FAILURE_STAGES.request,
            status >= 500 ? FAILURE_REASONS.unavailable : FAILURE_REASONS.rejected,
            providerMessage
        );
    }

    public isTransient(): boolean {
        return (
            this.reason === FAILURE_REASONS.unreachable ||
            this.reason === FAILURE_REASONS.rateLimited ||
            this.reason === FAILURE_REASONS.unavailable
        );
    }
}

export class TransientHistoryError extends Error {
    public readonly pairs: number;

    public constructor(pairs: number) {
        super('market-data.history_transient');
        this.name = 'TransientHistoryError';
        this.pairs = pairs;
    }
}
