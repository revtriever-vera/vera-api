import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { OnboardingLogService } from './onboarding-log.service';
import { OnboardingPendingFactPort, PendingFact } from './onboarding-pending-fact.port';

export type PendingFactCounts = ReadonlyMap<PendingFact, number | null>;

@Injectable()
export class OnboardingPendingFactRegistry {
    public constructor(
        private readonly discovery: DiscoveryService,
        private readonly log: OnboardingLogService
    ) {}

    public async measure(companyId: string, facts: ReadonlySet<PendingFact>): Promise<PendingFactCounts> {
        const ports: OnboardingPendingFactPort[] = this.ports().filter((port: OnboardingPendingFactPort): boolean => facts.has(port.fact));
        const entries: [PendingFact, number | null][] = await Promise.all(
            ports.map(async (port: OnboardingPendingFactPort): Promise<[PendingFact, number | null]> => [
                port.fact,
                await this.countOne(port, companyId)
            ])
        );
        return new Map<PendingFact, number | null>(entries);
    }

    private async countOne(port: OnboardingPendingFactPort, companyId: string): Promise<number | null> {
        try {
            return await port.count(companyId);
        } catch (error: unknown) {
            this.log.pendingFactFailed(port.fact, error);
            return null;
        }
    }

    private ports(): OnboardingPendingFactPort[] {
        return this.discovery
            .getProviders()
            .map((wrapper: InstanceWrapper): unknown => wrapper.instance)
            .filter((instance: unknown): instance is OnboardingPendingFactPort => instance instanceof OnboardingPendingFactPort);
    }
}
