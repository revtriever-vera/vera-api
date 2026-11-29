import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { NoticeSummaryChainDomain } from '../domain/notice-summary-chain.domain';
import { NoticeCenterSettings, NoticeSummaryChain } from '../domain/notices.types';
import { ChainPlan, chainAfterRun, nextSummarySlot, pendingRunOf, SUMMARY_MAX_EMPTY_WEEKS, summarySlotOn } from '../domain/weekly-summary';
import { NoticeMoment, NoticeScheduleService } from './notice-schedule.service';
import { NoticeSummaryPublisher } from './notice-summary-publisher.service';
import { NoticesLogService } from './notices-log.service';
import { WeeklySummaryLinesService } from './weekly-summary-lines.service';

@Injectable()
export class NoticeSummaryScheduleService {
    public constructor(
        private readonly chains: NoticeSummaryChainDomain,
        private readonly schedule: NoticeScheduleService,
        private readonly publisher: NoticeSummaryPublisher,
        private readonly lines: WeeklySummaryLinesService,
        private readonly logs: NoticesLogService
    ) {}

    public get settings(): NoticeCenterSettings {
        return this.schedule.settings;
    }

    public async moment(): Promise<NoticeMoment> {
        return this.schedule.moment();
    }

    public isOpen(moment: NoticeMoment): boolean {
        return this.schedule.isOpen(moment);
    }

    public async current(): Promise<NoticeSummaryChain | null> {
        return this.chains.current();
    }

    /** Garante o resumo da próxima segunda para a conta e zera a contagem de semanas vazias. Nunca lança: o resumo não pode derrubar quem o chama. */
    @AsCompany()
    public async ensure(companyId: string): Promise<void> {
        if (!this.settings.enabled) {
            return;
        }
        try {
            await this.place(companyId, true);
        } catch (error: unknown) {
            this.logs.summaryScheduleFailed(error);
        }
    }

    @AsCompany()
    public async backfill(companyId: string): Promise<boolean> {
        const chain: NoticeSummaryChain | null = await this.chains.current();
        const moment: NoticeMoment = await this.schedule.moment();
        if (chain !== null && chain.emptyWeeks >= SUMMARY_MAX_EMPTY_WEEKS && pendingRunOf(chain, moment.today) === null) {
            return false;
        }
        await this.place(companyId, false);
        return true;
    }

    public async backfillAll(): Promise<number> {
        if (!this.settings.enabled) {
            return 0;
        }
        const companyIds: string[] = await this.lines.companyIdsWithData();
        let scheduled: number = 0;
        for (const companyId of companyIds) {
            scheduled += (await this.backfill(companyId)) ? 1 : 0;
        }
        this.logs.summaryBackfilled(companyIds.length, scheduled);
        return scheduled;
    }

    public async requestBackfill(): Promise<void> {
        if (!this.settings.enabled) {
            return;
        }
        try {
            await this.publisher.requestBackfill(new Date());
        } catch (error: unknown) {
            this.logs.summaryScheduleFailed(error);
        }
    }

    public async finishRun(companyId: string, chain: NoticeSummaryChain, date: string, hadLines: boolean): Promise<ChainPlan> {
        return this.advance(companyId, chain, date, chainAfterRun(chain, date, hadLines));
    }

    public async skipRun(companyId: string, chain: NoticeSummaryChain, date: string): Promise<ChainPlan> {
        const moment: NoticeMoment = await this.schedule.moment();
        return this.advance(companyId, chain, date, {
            emptyWeeks: chain.emptyWeeks,
            next: nextSummarySlot(moment.timeZone, moment.now).date
        });
    }

    public async deliverSoon(companyId: string, userId: string, moment: NoticeMoment): Promise<void> {
        await this.schedule.schedule(companyId, userId, this.schedule.nextSlot(moment), moment);
    }

    private async advance(companyId: string, chain: NoticeSummaryChain, date: string, plan: ChainPlan): Promise<ChainPlan> {
        const finished: boolean = await this.chains.finish(chain, {
            lastRunOn: date,
            emptyWeeks: plan.emptyWeeks,
            scheduledFor: plan.next
        });
        if (finished && plan.next !== null) {
            const moment: NoticeMoment = await this.schedule.moment();
            await this.publisher.schedule(companyId, summarySlotOn(moment.timeZone, plan.next), moment.now);
        }
        return plan;
    }

    private async place(companyId: string, resetEmpty: boolean): Promise<void> {
        const moment: NoticeMoment = await this.schedule.moment();
        const date: string = pendingRunOf(await this.chains.current(), moment.today) ?? nextSummarySlot(moment.timeZone, moment.now).date;
        await this.chains.schedule(date, resetEmpty);
        await this.publisher.schedule(companyId, summarySlotOn(moment.timeZone, date), moment.now);
        this.logs.summaryScheduled(date, resetEmpty);
    }
}
