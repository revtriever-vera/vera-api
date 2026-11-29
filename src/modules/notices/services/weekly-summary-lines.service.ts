import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { AccountModulesService } from '../../identity/services/account-modules.service';
import { SummaryLine, SummaryRequest } from '../domain/weekly-summary';
import { NoticesLogService } from './notices-log.service';
import { WeeklySummarySourcePort } from './weekly-summary-source.port';

function byOrder(left: WeeklySummarySourcePort, right: WeeklySummarySourcePort): number {
    return left.order - right.order;
}

@Injectable()
export class WeeklySummaryLinesService {
    public constructor(
        private readonly discovery: DiscoveryService,
        private readonly modules: AccountModulesService,
        private readonly logs: NoticesLogService
    ) {}

    public async linesFor(request: SummaryRequest): Promise<SummaryLine[]> {
        const enabled: Awaited<ReturnType<AccountModulesService['current']>> = await this.modules.current();
        const sources: WeeklySummarySourcePort[] = this.sources().filter(
            (candidate: WeeklySummarySourcePort): boolean => enabled[candidate.module]
        );
        const lines: SummaryLine[] = [];
        for (const source of sources) {
            lines.push(...(await this.linesOf(source, request)));
        }
        return lines;
    }

    public async companyIdsWithData(): Promise<string[]> {
        const lists: (readonly string[])[] = [];
        for (const source of this.sources()) {
            lists.push(await source.companyIdsWithData());
        }
        return [...new Set(lists.flat())];
    }

    private async linesOf(source: WeeklySummarySourcePort, request: SummaryRequest): Promise<SummaryLine[]> {
        try {
            return await source.linesFor(request);
        } catch (error: unknown) {
            this.logs.summarySourceFailed(source.module, source.order, error);
            return [];
        }
    }

    private sources(): WeeklySummarySourcePort[] {
        return this.discovery
            .getProviders()
            .map((wrapper: InstanceWrapper): unknown => wrapper.instance)
            .filter((instance: unknown): instance is WeeklySummarySourcePort => instance instanceof WeeklySummarySourcePort)
            .sort(byOrder);
    }
}
