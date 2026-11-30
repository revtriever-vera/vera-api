import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { DateUtil } from '../../../shared/utils/date.util';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { NoticeCenterService } from '../../notices/services/notice-center.service';
import { SustainCoverageMonthDomain } from '../domain/sustain-coverage-month.domain';
import { sustainMilestoneData } from '../domain/sustain-milestone-line';
import {
    SUSTAIN_MILESTONE_EXPIRY_DAYS,
    SUSTAIN_MILESTONE_NOTICE_TYPE,
    SUSTAIN_MILESTONE_OUTCOMES,
    SustainMilestoneOutcome
} from '../domain/sustain-milestone.types';
import { milestoneNoticeKeyOf, milestoneToNotify } from '../domain/sustain-milestones';
import { Sustain } from '../domain/sustain.types';
import { SustainLogService } from '../services/sustain-log.service';
import { SustainReaderService } from '../services/sustain-reader.service';

function isSample(sustain: Sustain): boolean {
    return sustain.portfolio?.hasSample === true || sustain.spending?.hasSample === true;
}

@Injectable()
export class SustainMilestonesApplication {
    public constructor(
        private readonly reader: SustainReaderService,
        private readonly months: SustainCoverageMonthDomain,
        private readonly center: NoticeCenterService,
        private readonly timezones: CompanyTimezoneService,
        private readonly logs: SustainLogService
    ) {}

    /**
     * Fecha a cobertura do mês revisado (a mesma conta da tela) e, quando ela passa de um marco ainda não avisado, avisa no sino
     * o marco mais alto alcançado. Roda quando o Raio-X do mês fica guardado; uma nova tentativa relê o número guardado.
     */
    @AsCompany()
    public async recordMonth(companyId: string, month: string, now: Date = new Date()): Promise<SustainMilestoneOutcome> {
        const sustain: Sustain = await this.reader.read(now);
        if (sustain.coverage === null) {
            return this.done(month, SUSTAIN_MILESTONE_OUTCOMES.notReady, null);
        }
        if (isSample(sustain)) {
            return this.done(month, SUSTAIN_MILESTONE_OUTCOMES.sample, null);
        }
        const coverageBps: number = await this.months.record(month, sustain.coverage.totalBps);
        const milestoneBps: number | null = milestoneToNotify(coverageBps, await this.months.lastMilestoneBps());
        if (milestoneBps === null) {
            return this.done(month, SUSTAIN_MILESTONE_OUTCOMES.unchanged, null);
        }
        await this.announce(companyId, milestoneBps, now);
        await this.months.markMilestone(month, milestoneBps);
        return this.done(month, SUSTAIN_MILESTONE_OUTCOMES.notified, milestoneBps);
    }

    private async announce(companyId: string, milestoneBps: number, now: Date): Promise<void> {
        const today: string = await this.timezones.todayInCompany(now);
        await this.center.raise(companyId, {
            type: SUSTAIN_MILESTONE_NOTICE_TYPE,
            key: milestoneNoticeKeyOf(milestoneBps),
            data: sustainMilestoneData(milestoneBps),
            expiresOn: DateUtil.onlyDateString(DateUtil.addDays(new Date(`${today}T00:00:00Z`), SUSTAIN_MILESTONE_EXPIRY_DAYS))
        });
    }

    private done(month: string, outcome: SustainMilestoneOutcome, milestoneBps: number | null): SustainMilestoneOutcome {
        this.logs.milestoneEvaluated(month, outcome, milestoneBps);
        return outcome;
    }
}
