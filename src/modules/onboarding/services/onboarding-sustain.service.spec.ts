import { DiscoveryService } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ONBOARDING_SCRIPT } from '../domain/script/onboarding-steps';
import { SustainSpeech } from '../domain/script/script-sustain';
import { ScriptTurn } from '../domain/script/script.types';
import { OnboardingLogService } from './onboarding-log.service';
import { OnboardingSustainPort } from './onboarding-sustain.port';
import { OnboardingSustainService } from './onboarding-sustain.service';

const SPEECH: SustainSpeech = { told: 'full', paragraphs: ['Seus investimentos já sustentam 17% dos seus gastos.'], summary: null };

class FakePort extends OnboardingSustainPort {
    public readonly calls: string[] = [];

    public constructor(private readonly outcome: SustainSpeech | Error) {
        super();
    }

    public speech(locale: string): Promise<SustainSpeech | null> {
        this.calls.push(locale);
        return this.outcome instanceof Error ? Promise.reject(this.outcome) : Promise.resolve(this.outcome);
    }
}

interface Setup {
    readonly service: OnboardingSustainService;
    readonly told: ReturnType<typeof vi.fn>;
    readonly failed: ReturnType<typeof vi.fn>;
}

function serviceOver(instances: readonly unknown[]): Setup {
    const discovery: DiscoveryService = {
        getProviders: () => instances.map((instance: unknown) => ({ instance }))
    } as unknown as DiscoveryService;
    const told: ReturnType<typeof vi.fn> = vi.fn();
    const failed: ReturnType<typeof vi.fn> = vi.fn();
    const log: OnboardingLogService = { sustainTold: told, sustainFailed: failed } as unknown as OnboardingLogService;
    return { service: new OnboardingSustainService(discovery, log), told, failed };
}

const TURN: ScriptTurn = ONBOARDING_SCRIPT.initial(null);

describe('OnboardingSustainService', () => {
    it('com dado gravado, pede a fala em pt-BR à porta registrada e registra o que disse', async () => {
        const port: FakePort = new FakePort(SPEECH);
        const { service, told } = serviceOver([{}, port]);

        const said: ScriptTurn = await service.told({ before: TURN.state, wrote: true }, TURN);

        expect(port.calls).toEqual(['pt-BR']);
        expect(said.state.sustainTold).toBe('full');
        expect(said.messages).toHaveLength(TURN.messages.length + 1);
        expect(told).toHaveBeenCalledWith('full');
    });

    it('sem momento do sustento, nem consulta a porta', async () => {
        const port: FakePort = new FakePort(SPEECH);
        const { service } = serviceOver([port]);

        await expect(service.told({ before: TURN.state, wrote: false }, TURN)).resolves.toBe(TURN);
        await expect(service.told(null, TURN)).resolves.toBe(TURN);
        expect(port.calls).toEqual([]);
    });

    it('a porta que falha não derruba o roteiro, e sem porta registrada nada muda', async () => {
        const failing: Setup = serviceOver([new FakePort(new Error('boom'))]);
        const none: Setup = serviceOver([]);

        await expect(failing.service.told({ before: TURN.state, wrote: true }, TURN)).resolves.toBe(TURN);
        expect(failing.failed).toHaveBeenCalledTimes(1);
        await expect(none.service.told({ before: TURN.state, wrote: true }, TURN)).resolves.toBe(TURN);
    });
});
