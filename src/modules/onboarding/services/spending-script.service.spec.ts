import { describe, expect, it, vi } from 'vitest';
import { BankConnectionReaderService } from '../../bank-connections/services/bank-connection-reader.service';
import { SpendingSettingsWriterService } from '../../spending-summary/services/spending-settings-writer.service';
import { StatementFileIntakeService } from '../../statement-import/services/statement-file-intake.service';
import { ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { ScriptState } from '../domain/script/script.types';
import { SpendingScriptService } from './spending-script.service';

function makeService(connected: number) {
    const countConnected = vi.fn().mockResolvedValue(connected);
    const countActive = vi.fn().mockResolvedValue(99);
    const isOpen = vi.fn().mockResolvedValue(true);
    const commitReading = vi.fn().mockResolvedValue({
        importId: '01970000-0000-7000-8000-000000000001',
        accountId: '01970000-0000-7000-8000-000000000002',
        accountName: 'Nubank',
        inserted: 3,
        duplicates: 0,
        uncategorized: 0,
        periodStart: '2026-10-01',
        periodEnd: '2026-10-05'
    });
    const update = vi.fn().mockResolvedValue(undefined);
    const service = new SpendingScriptService(
        { formatOf: vi.fn(), read: vi.fn(), isOpen, commitReading } as unknown as StatementFileIntakeService,
        { update } as unknown as SpendingSettingsWriterService,
        { countConnected, countActive } as unknown as BankConnectionReaderService
    );
    return { service, countConnected, countActive, isOpen, commitReading, update };
}

function baseState(): ScriptState {
    return ONBOARDING_SCRIPT.initial('Marina').state;
}

describe('SpendingScriptService', () => {
    it.each(['BANK_CONNECTED', 'PLUGGY_CONNECTED', 'CREDENTIALS_SAVED'] as const)(
        'prepara %s consultando somente conexões autorizadas via countConnected',
        async (type) => {
            const { service, countConnected, countActive } = makeService(2);

            const prepared = await service.prepared(baseState(), { type });

            expect(prepared).toEqual({ type, connections: 2 });
            expect(countConnected).toHaveBeenCalledTimes(1);
            expect(countActive).not.toHaveBeenCalled();
        }
    );

    it('repassa ações que não precisam de preparo', async () => {
        const { service } = makeService(1);
        const action = { type: 'SPEND_PATH', path: 'bank' } as const;

        expect(await service.prepared(baseState(), action)).toEqual(action);
    });

    it('salva a meta de economia via SpendingSettingsWriterService', async () => {
        const { service, update } = makeService(0);

        await service.saveGoal(2000);

        expect(update).toHaveBeenCalledWith({ savingsGoalBps: 2000 });
    });
});
