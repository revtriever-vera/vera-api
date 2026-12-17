import { describe, expect, it, vi } from 'vitest';
import { BankConnectionReaderService } from '../../bank-connections/services/bank-connection-reader.service';
import { CredentialsVaultService } from '../../bank-connections/services/credentials-vault.service';
import { SpendingSettingsWriterService } from '../../spending-summary/services/spending-settings-writer.service';
import { StatementFileIntakeService } from '../../statement-import/services/statement-file-intake.service';
import { SpendingScriptService } from './spending-script.service';

function build(): { readonly service: SpendingScriptService; readonly update: ReturnType<typeof vi.fn> } {
    const update: ReturnType<typeof vi.fn> = vi.fn();
    const service: SpendingScriptService = new SpendingScriptService(
        {} as unknown as StatementFileIntakeService,
        { update } as unknown as SpendingSettingsWriterService,
        {} as unknown as CredentialsVaultService,
        {} as unknown as BankConnectionReaderService
    );
    return { service, update };
}

describe('SpendingScriptService.saveGoal', () => {
    it('só a meta: grava a meta e não mexe na renda', async () => {
        const { service, update } = build();

        await service.saveGoal(2000, null);

        expect(update).toHaveBeenCalledWith({ savingsGoalBps: 2000 });
    });

    it('meta e renda: grava a meta e a renda declarada, que passa a valer', async () => {
        const { service, update } = build();

        await service.saveGoal(1000, 800_000);

        expect(update).toHaveBeenCalledWith({ savingsGoalBps: 1000, incomeMode: 'declared', declaredIncomeMinor: 800_000 });
    });

    it('só a renda: grava a renda declarada sem meta nova', async () => {
        const { service, update } = build();

        await service.saveGoal(null, 550_050);

        expect(update).toHaveBeenCalledWith({ incomeMode: 'declared', declaredIncomeMinor: 550_050 });
    });
});
