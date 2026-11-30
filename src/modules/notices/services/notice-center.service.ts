import { Injectable } from '@nestjs/common';
import { AsCompany } from '../../../core/context/as-company.decorator';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { MemberRecipient, MemberRecipientsService } from '../../identity/services/member-recipients.service';
import { NoticeItemDomain } from '../domain/notice-item.domain';
import { NoticeSendDomain } from '../domain/notice-send.domain';
import { InvalidNoticeExpiryError } from '../domain/notices.errors';
import {
    DeliverySlot,
    LIST_ONLY_REASONS,
    NOTICE_STATUSES,
    NoticeInsert,
    NoticeRow,
    NoticeTypeDefinition,
    RaiseNoticeRequest,
    RaiseOutcome
} from '../domain/notices.types';
import { NoticeAudienceService } from './notice-audience.service';
import { NoticeMoment, NoticeScheduleService } from './notice-schedule.service';
import { NoticeSummaryScheduleService } from './notice-summary-schedule.service';
import { NoticesLogService } from './notices-log.service';
import { NoticeTypeRegistry } from './notice-type.registry';

export type { RaiseNoticeRequest, RaiseOutcome } from '../domain/notices.types';

const LOCAL_DATE: RegExp = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

interface RaiseMoment extends NoticeMoment {
    readonly slot: DeliverySlot;
    readonly paused: ReadonlySet<string>;
}

@Injectable()
export class NoticeCenterService {
    public constructor(
        private readonly types: NoticeTypeRegistry,
        private readonly audience: NoticeAudienceService,
        private readonly sends: NoticeSendDomain,
        private readonly items: NoticeItemDomain,
        private readonly recipients: MemberRecipientsService,
        private readonly schedule: NoticeScheduleService,
        private readonly summaries: NoticeSummaryScheduleService,
        private readonly logs: NoticesLogService
    ) {}

    /** Com a entrega desligada a central só guarda o aviso na lista, sem reservar a chave: o caminho antigo do aviso segue valendo. */
    public delivers(): boolean {
        return this.schedule.settings.enabled;
    }

    @AsCompany()
    public async raise(companyId: string, request: RaiseNoticeRequest): Promise<RaiseOutcome> {
        const definition: NoticeTypeDefinition = this.types.require(request.type);
        this.types.requireLine(request.type);
        if (!LOCAL_DATE.test(request.expiresOn)) {
            throw new InvalidNoticeExpiryError(request.type);
        }
        const optedOut: Set<string> = await this.audience.optedOutUserIds(request.type);
        const candidates: MemberRecipient[] = (await this.candidatesOf(request.userId)).filter(
            (recipient: MemberRecipient): boolean => !optedOut.has(recipient.userId)
        );
        const moment: RaiseMoment = await this.momentOf();
        let raised: number = 0;
        for (const recipient of candidates) {
            raised += (await this.raiseFor(companyId, recipient.userId, request, definition, moment)) ? 1 : 0;
        }
        this.logs.raised(request.type, raised, candidates.length - raised);
        if (raised > 0 && definition.inAppOnly !== true) {
            await this.summaries.ensure(companyId);
        }
        return { raised, skipped: candidates.length - raised };
    }

    @UsingTransaction()
    public async store(userId: string, request: RaiseNoticeRequest, values: NoticeInsert): Promise<NoticeRow | null> {
        if (this.delivers() && (await this.sends.claim(userId, request.type, request.key)) === null) {
            return null;
        }
        return this.items.insertOnce(values);
    }

    private async raiseFor(
        companyId: string,
        userId: string,
        request: RaiseNoticeRequest,
        definition: NoticeTypeDefinition,
        moment: RaiseMoment
    ): Promise<boolean> {
        const values: NoticeInsert = this.insertOf(userId, request, definition, moment);
        const row: NoticeRow | null = await this.store(userId, request, values);
        if (row?.status === NOTICE_STATUSES.pending) {
            await this.schedule.schedule(companyId, userId, moment.slot, moment);
        }
        return row !== null;
    }

    private insertOf(userId: string, request: RaiseNoticeRequest, definition: NoticeTypeDefinition, moment: RaiseMoment): NoticeInsert {
        return {
            userId,
            type: request.type,
            key: request.key,
            data: request.data,
            priority: request.priority ?? definition.priority,
            expiresOn: request.expiresOn,
            ...this.stateOf(userId, request.expiresOn, moment, definition)
        };
    }

    private stateOf(
        userId: string,
        expiresOn: string,
        moment: RaiseMoment,
        definition: NoticeTypeDefinition
    ): Pick<NoticeInsert, 'status' | 'deliverOn' | 'reason'> {
        if (expiresOn < moment.today) {
            return { status: NOTICE_STATUSES.expired, deliverOn: null, reason: null };
        }
        if (definition.inAppOnly === true) {
            return { status: NOTICE_STATUSES.listOnly, deliverOn: null, reason: LIST_ONLY_REASONS.inAppOnly };
        }
        if (moment.paused.has(userId)) {
            return { status: NOTICE_STATUSES.listOnly, deliverOn: null, reason: LIST_ONLY_REASONS.paused };
        }
        if (!this.schedule.settings.enabled) {
            return { status: NOTICE_STATUSES.listOnly, deliverOn: null, reason: LIST_ONLY_REASONS.deliveryDisabled };
        }
        if (expiresOn < moment.slot.date) {
            return { status: NOTICE_STATUSES.listOnly, deliverOn: null, reason: LIST_ONLY_REASONS.windowClosed };
        }
        return { status: NOTICE_STATUSES.pending, deliverOn: moment.slot.date, reason: null };
    }

    private async momentOf(): Promise<RaiseMoment> {
        const moment: NoticeMoment = await this.schedule.moment();
        return { ...moment, slot: this.schedule.nextSlot(moment), paused: await this.audience.pausedUserIds() };
    }

    private async candidatesOf(userId: string | undefined): Promise<MemberRecipient[]> {
        if (userId === undefined) {
            return this.recipients.list();
        }
        const person: MemberRecipient | null = await this.recipients.find(userId);
        return person === null ? [] : [person];
    }
}
