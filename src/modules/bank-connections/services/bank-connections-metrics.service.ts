import { Injectable } from '@nestjs/common';
import { MetricsService } from '../../../core/observability/metrics.service';
import { ProviderEndpoint } from './bank-connections-log.service';

const REQUESTS_TOTAL: string = 'vera_bank_provider_requests_total';
const SYNC_TOTAL: string = 'vera_bank_sync_total';
const SYNC_DURATION: string = 'vera_bank_sync_duration_seconds';
const TRANSACTIONS_FETCHED: string = 'vera_bank_transactions_fetched_total';
const CONNECTIONS_GAUGE: string = 'vera_bank_connections';
const HTTP_OK_FLOOR: number = 200;
const HTTP_REDIRECT_FLOOR: number = 300;
const HTTP_CLIENT_ERROR_FLOOR: number = 400;
const HTTP_SERVER_ERROR_FLOOR: number = 500;
const HTTP_TOO_MANY_REQUESTS: number = 429;

export function statusClassOf(status: number | null): string {
    if (status === null) {
        return 'network';
    }
    if (status === HTTP_TOO_MANY_REQUESTS) {
        return '429';
    }
    if (status >= HTTP_SERVER_ERROR_FLOOR) {
        return '5xx';
    }
    if (status >= HTTP_CLIENT_ERROR_FLOOR) {
        return '4xx';
    }
    return status >= HTTP_OK_FLOOR && status < HTTP_REDIRECT_FLOOR ? '2xx' : 'other';
}

@Injectable()
export class BankConnectionsMetricsService {
    public constructor(private readonly metrics: MetricsService) {}

    public providerRequest(endpoint: ProviderEndpoint, status: number | null): void {
        this.metrics.count(REQUESTS_TOTAL, { endpoint, status: statusClassOf(status) });
    }

    public syncFinished(trigger: string, result: string, durationSeconds: number): void {
        this.metrics.count(SYNC_TOTAL, { trigger, result });
        this.metrics.observe(SYNC_DURATION, durationSeconds);
    }

    public transactionsFetched(total: number): void {
        if (total > 0) {
            this.metrics.count(TRANSACTIONS_FETCHED, {}, total);
        }
    }

    public connections(status: string, total: number): void {
        this.metrics.gauge(CONNECTIONS_GAUGE, total, { status });
    }
}
