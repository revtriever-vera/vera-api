import { DiscoveryService } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AlsAppContext } from '../../../core/context/als-app-context';
import { ContextHolder } from '../../../core/context/as-company.decorator';
import { DatabaseClient } from '../../../core/database/database.client';
import { TransactionalContext } from '../../../core/database/using-transaction.decorator';
import { OnboardingArea, OnboardingAreaSummary, OnboardingAreaSummaryPort } from '../../onboarding/services/onboarding-area-summary.port';
import { CompanyDomain } from '../domain/company.domain';
import { User } from '../domain/identity.types';
import { AccountDeletionLogDomain } from '../domain/account-deletion-log.domain';
import { UserDomain } from '../domain/user.domain';
import { AccountDataPresencePort } from './account-data-presence.port';
import { AccountDataRegistry } from './account-data.registry';
import { AccountEmptinessService } from './account-emptiness.service';

const context: AlsAppContext = new AlsAppContext();
ContextHolder.set(context);

async function inContext<T>(fn: () => Promise<T>): Promise<T> {
    return context.run({ requestId: 'test', locale: 'pt-BR' }, fn);
}

class ScriptedSummary extends OnboardingAreaSummaryPort {
    public constructor(
        public readonly area: OnboardingArea,
        private readonly items: number | Error
    ) {
        super();
    }

    public summarize(): Promise<OnboardingAreaSummary> {
        return this.items instanceof Error
            ? Promise.reject(this.items)
            : Promise.resolve({ items: this.items, amountCents: null, currency: null });
    }
}

class ScriptedPresence extends AccountDataPresencePort {
    public constructor(
        public readonly area: string,
        private readonly present: boolean | Error
    ) {
        super();
    }

    public hasRealData(): Promise<boolean> {
        return this.present instanceof Error ? Promise.reject(this.present) : Promise.resolve(this.present);
    }
}

type CheckPort = ScriptedSummary | ScriptedPresence;

interface Rig {
    readonly service: AccountEmptinessService;
    readonly eraseAll: ReturnType<typeof vi.fn>;
    readonly lockForRemoval: ReturnType<typeof vi.fn>;
    readonly captureBeforeRemoval: ReturnType<typeof vi.fn>;
    readonly eraseCompany: ReturnType<typeof vi.fn>;
    readonly order: string[];
}

function build(ports: readonly CheckPort[], members: number = 1, lockedCompany: unknown = { id: 'c' }): Rig {
    const order: string[] = [];
    TransactionalContext.set({
        withTransaction: async <T>(fn: () => Promise<T>): Promise<T> => {
            order.push('tx:start');
            const result: T = await fn();
            order.push('tx:end');
            return result;
        }
    } as unknown as DatabaseClient);
    const eraseAll: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => {
        order.push('erasers');
        return Promise.resolve([{ area: 'assets', erased: 0 }]);
    });
    const lockForRemoval: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => {
        order.push('lock');
        return Promise.resolve(lockedCompany);
    });
    const captureBeforeRemoval: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => {
        order.push('capture');
        return Promise.resolve();
    });
    const eraseCompany: ReturnType<typeof vi.fn> = vi.fn().mockImplementation(() => {
        order.push('delete');
        return Promise.resolve(true);
    });
    const service: AccountEmptinessService = new AccountEmptinessService(
        { getProviders: () => ports.map((instance: CheckPort) => ({ instance })) } as unknown as DiscoveryService,
        { listMembers: vi.fn().mockResolvedValue(Array.from({ length: members }, (): User => ({}) as User)) } as unknown as UserDomain,
        { lockForRemoval, eraseCompany } as unknown as CompanyDomain,
        {
            record: vi.fn().mockImplementation(() => {
                order.push('log');
                return Promise.resolve({});
            })
        } as unknown as AccountDeletionLogDomain,
        { eraseAll, captureBeforeRemoval } as unknown as AccountDataRegistry
    );
    return { service, eraseAll, lockForRemoval, captureBeforeRemoval, eraseCompany, order };
}

describe('AccountEmptinessService', () => {
    it('é vazia quando nenhuma área tem item, nenhuma presença aponta dado real e só há uma pessoa', async () => {
        const rig: Rig = build([
            new ScriptedSummary('assets', 0),
            new ScriptedSummary('banks', 0),
            new ScriptedPresence('transactions', false),
            new ScriptedPresence('bank_connections', false)
        ]);

        expect(await inContext(async () => rig.service.isEmpty('company-1'))).toBe(true);
    });

    it('cada área com dado, presença de dado real e mais de uma pessoa torna a conta não vazia', async () => {
        expect(
            await inContext(async () => build([new ScriptedSummary('assets', 2), new ScriptedSummary('banks', 0)]).service.isEmpty('c'))
        ).toBe(false);
        expect(
            await inContext(async () => build([new ScriptedSummary('assets', 0), new ScriptedSummary('banks', 1)]).service.isEmpty('c'))
        ).toBe(false);
        expect(
            await inContext(async () =>
                build([new ScriptedSummary('banks', 0), new ScriptedPresence('transactions', true)]).service.isEmpty('c')
            )
        ).toBe(false);
        expect(
            await inContext(async () =>
                build([new ScriptedSummary('banks', 0), new ScriptedPresence('bank_connections', true)]).service.isEmpty('c')
            )
        ).toBe(false);
        expect(await inContext(async () => build([new ScriptedSummary('assets', 0)], 2).service.isEmpty('c'))).toBe(false);
    });

    it('na dúvida (qualquer porta falhou) a conta não é vazia, e a meta não entra na conta', async () => {
        expect(await inContext(async () => build([new ScriptedSummary('assets', new Error('down'))]).service.isEmpty('c'))).toBe(false);
        expect(await inContext(async () => build([new ScriptedPresence('transactions', new Error('down'))]).service.isEmpty('c'))).toBe(
            false
        );
        expect(await inContext(async () => build([new ScriptedPresence('bank_connections', new Error('down'))]).service.isEmpty('c'))).toBe(
            false
        );
        expect(await inContext(async () => build([new ScriptedSummary('target', 5)]).service.isEmpty('c'))).toBe(true);
    });

    it('só apaga a company quando está vazia e bloqueia a company antes da captura', async () => {
        const empty: Rig = build([new ScriptedSummary('assets', 0), new ScriptedPresence('transactions', false)]);
        expect(await inContext(async () => empty.service.eraseIfEmpty('c'))).toBe(true);
        expect(empty.lockForRemoval).toHaveBeenCalledWith('c');
        expect(empty.eraseCompany).toHaveBeenCalledWith('c');
        expect(empty.captureBeforeRemoval).toHaveBeenCalledWith('c');
        expect(empty.order).toEqual(['erasers', 'tx:start', 'lock', 'log', 'capture', 'delete', 'tx:end']);

        const gone: Rig = build([new ScriptedSummary('assets', 0)], 1, null);
        expect(await inContext(async () => gone.service.eraseIfEmpty('c'))).toBe(true);
        expect(gone.order).toEqual(['erasers', 'tx:start', 'lock', 'tx:end']);
        expect(gone.captureBeforeRemoval).not.toHaveBeenCalled();
        expect(gone.eraseCompany).not.toHaveBeenCalled();

        const full: Rig = build([new ScriptedSummary('assets', 1)]);
        expect(await inContext(async () => full.service.eraseIfEmpty('c'))).toBe(false);
        expect(full.eraseAll).not.toHaveBeenCalled();
        expect(full.lockForRemoval).not.toHaveBeenCalled();
        expect(full.captureBeforeRemoval).not.toHaveBeenCalled();
        expect(full.eraseCompany).not.toHaveBeenCalled();

        const withRealTx: Rig = build([new ScriptedSummary('banks', 0), new ScriptedPresence('transactions', true)]);
        expect(await inContext(async () => withRealTx.service.eraseIfEmpty('c'))).toBe(false);
        expect(withRealTx.eraseAll).not.toHaveBeenCalled();
        expect(withRealTx.eraseCompany).not.toHaveBeenCalled();
    });
});
