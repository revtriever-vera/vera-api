import { describe, expect, it, vi } from 'vitest';
import { BankConnectionReaderService } from '../../bank-connections/services/bank-connection-reader.service';
import { MalvoAvailabilityService } from '../../bank-connections/services/malvo-availability.service';
import { SpendingSettingsWriterService } from '../../spending-summary/services/spending-settings-writer.service';
import { StatementFileIntakeService } from '../../statement-import/services/statement-file-intake.service';
import { ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { ScriptState } from '../domain/script/script.types';
import { SpendingScriptService } from './spending-script.service';

function makeService(authorized: number, enabled: boolean = true) {
    const countAuthorized = vi.fn().mockResolvedValue(authorized);
    const countConnected = vi.fn().mockResolvedValue(99);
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
        { countAuthorized, countConnected, countActive } as unknown as BankConnectionReaderService,
        { enabled } as unknown as MalvoAvailabilityService
    );
    return { service, countAuthorized, countConnected, countActive, isOpen, commitReading, update };
}

function baseState(): ScriptState {
    return ONBOARDING_SCRIPT.initial('Marina').state;
}

describe('SpendingScriptService', () => {
    it('expõe a disponibilidade da integração bancária como dado puro', () => {
        expect(makeService(0, true).service.capabilities()).toEqual({ bankConnectionsEnabled: true });
        expect(makeService(0, false).service.capabilities()).toEqual({ bankConnectionsEnabled: false });
    });

    it.each(['BANK_CONNECTED', 'PLUGGY_CONNECTED', 'CREDENTIALS_SAVED', 'PLUGGY_RANGE'] as const)(
        'prepara %s consultando somente conexões ativas com consentimento válido via countAuthorized',
        async (type) => {
            const { service, countAuthorized, countConnected, countActive } = makeService(2);

            const prepared = await service.prepared(baseState(), { type });

            expect(prepared).toEqual({ type, connections: 2 });
            expect(countAuthorized).toHaveBeenCalledTimes(1);
            expect(countConnected).not.toHaveBeenCalled();
            expect(countActive).not.toHaveBeenCalled();
        }
    );

    it('prepara RESUME pausado em pluggyRange consultando countAuthorized, mas não em outros passos', async () => {
        const { service, countAuthorized } = makeService(1);
        const pausedRange: ScriptState = { ...baseState(), status: 'paused', plan: ['pluggyRange'] };
        const pausedOther: ScriptState = { ...baseState(), status: 'paused', plan: ['spendPath'] };

        expect(await service.prepared(pausedRange, { type: 'RESUME' })).toEqual({ type: 'RESUME', authorizedConnections: 1 });
        expect(countAuthorized).toHaveBeenCalledTimes(1);
        expect(await service.prepared(pausedOther, { type: 'RESUME' })).toEqual({ type: 'RESUME' });
        expect(countAuthorized).toHaveBeenCalledTimes(1);
    });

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
