import { describe, expect, it, vi } from 'vitest';
import { LogService } from '../../../core/observability/log.service';
import { MetricsService } from '../../../core/observability/metrics.service';
import { ManualPricesLogService } from './manual-prices-log.service';

describe('ManualPricesLogService', () => {
    it('registra o mercado, a idade e se houve conversão, nunca o preço nem o ticker, e conta cada gravação', () => {
        const info: ReturnType<typeof vi.fn> = vi.fn();
        const count: ReturnType<typeof vi.fn> = vi.fn();
        const logs: ManualPricesLogService = new ManualPricesLogService(
            { info } as unknown as LogService,
            {
                count
            } as unknown as MetricsService
        );

        logs.saved({ market: 'US', ageDays: 3, converted: true });
        logs.removed(false);

        expect(info.mock.calls.map((call: unknown[]) => call[0])).toEqual([
            { message: 'manual price saved', identifier: 'positions-manual-price', meta: { market: 'US', ageDays: 3, converted: true } },
            { message: 'manual price removed', identifier: 'positions-manual-price', meta: { found: false } }
        ]);
        expect(count.mock.calls).toEqual([
            ['vera_manual_prices_total', { action: 'saved', market: 'US' }],
            ['vera_manual_prices_total', { action: 'removed' }]
        ]);
    });
});
