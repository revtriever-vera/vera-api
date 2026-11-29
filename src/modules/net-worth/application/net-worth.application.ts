import { Injectable } from '@nestjs/common';
import { UsingTransaction } from '../../../core/database/using-transaction.decorator';
import { ANY_HOLDER, HolderFilter } from '../../../shared/holder/holder-filter';
import { CompanyTimezoneService } from '../../identity/services/company-timezone.service';
import { MemberDirectoryService } from '../../identity/services/member-directory.service';
import { LinkableSeries, RecurringLinkService } from '../../recurring/services/recurring-link.service';
import { assertInstallmentFields, assertSeriesLinkable } from '../domain/net-worth-installments';
import { assertInformedValue, assertNotFuture, assertRoomForActive } from '../domain/net-worth-rules';
import { NetWorthItemDomain } from '../domain/net-worth-item.domain';
import { NetWorthItemNotFoundError } from '../domain/net-worth.errors';
import {
    AddNetWorthValueInput,
    CreateNetWorthItemInput,
    NetWorthItem,
    NetWorthItemChanges,
    NetWorthValue,
    UpdateNetWorthItemInput
} from '../domain/net-worth.types';
import { NetWorthReaderService } from '../services/net-worth-reader.service';
import { NetWorthHistory, NetWorthItemDetail, NetWorthOverview } from '../validation/net-worth.schemas';

@Injectable()
export class NetWorthApplication {
    public constructor(
        private readonly items: NetWorthItemDomain,
        private readonly reader: NetWorthReaderService,
        private readonly members: MemberDirectoryService,
        private readonly timezones: CompanyTimezoneService,
        private readonly recurring: RecurringLinkService
    ) {}

    public async overview(filter: HolderFilter): Promise<NetWorthOverview> {
        return this.reader.overview(filter);
    }

    public async history(months: number): Promise<NetWorthHistory> {
        return this.reader.history(months);
    }

    public async get(id: string): Promise<NetWorthItemDetail> {
        return this.reader.item(id);
    }

    public async create(input: CreateNetWorthItemInput): Promise<NetWorthItemDetail> {
        return this.reader.detailOf(await this.createItem(input));
    }

    public async addValue(id: string, input: AddNetWorthValueInput): Promise<NetWorthItemDetail> {
        return this.reader.detailOf(await this.informValue(id, input));
    }

    public async update(id: string, input: UpdateNetWorthItemInput): Promise<NetWorthItemDetail> {
        return this.reader.detailOf(await this.updateItem(id, input));
    }

    @UsingTransaction()
    public async remove(id: string): Promise<void> {
        await this.items.lockWrites();
        if (!(await this.items.remove(id))) {
            throw new NetWorthItemNotFoundError(id);
        }
    }

    @UsingTransaction()
    private async createItem(input: CreateNetWorthItemInput): Promise<NetWorthItem> {
        assertInstallmentFields(input.kind, input);
        const value: NetWorthValue = await this.informedValueOf(input);
        await this.items.lockWrites();
        const holderUserId: string | null = await this.holderOf(input.holderUserId);
        assertRoomForActive(await this.items.countActive());
        return this.items.create({
            kind: input.kind,
            name: input.name ?? null,
            holderUserId,
            installmentMinor: input.installmentMinor ?? null,
            value
        });
    }

    @UsingTransaction()
    private async informValue(id: string, input: AddNetWorthValueInput): Promise<NetWorthItem> {
        const value: NetWorthValue = await this.informedValueOf(input);
        await this.items.lockWrites();
        const current: NetWorthItem = await this.require(id);
        assertInstallmentFields(current.kind, input);
        return this.found(id, await this.items.informValue(current.id, value));
    }

    @UsingTransaction()
    private async updateItem(id: string, input: UpdateNetWorthItemInput): Promise<NetWorthItem> {
        await this.items.lockWrites();
        const current: NetWorthItem = await this.require(id);
        assertInstallmentFields(current.kind, input);
        const changes: NetWorthItemChanges = await this.changesOf(current, input);
        return this.found(id, await this.items.update(id, changes));
    }

    private async linkedSeriesOf(current: NetWorthItem, requested: string | null | undefined): Promise<string | null | undefined> {
        if (requested === undefined || requested === null || requested === current.recurringSeriesId) {
            return requested;
        }
        const series: LinkableSeries | null = await this.recurring.find(requested);
        const elsewhere: boolean = (await this.items.list(ANY_HOLDER)).some(
            (item: NetWorthItem): boolean => item.id !== current.id && item.recurringSeriesId === requested
        );
        assertSeriesLinkable(requested, series, elsewhere);
        return (await this.recurring.confirmAsDetected(requested)).id;
    }

    private async changesOf(current: NetWorthItem, input: UpdateNetWorthItemInput): Promise<NetWorthItemChanges> {
        if (input.endedOn !== undefined && input.endedOn !== null) {
            assertNotFuture('endedOn', input.endedOn, await this.timezones.todayInCompany());
        }
        if (input.endedOn === null && current.endedOn !== null) {
            assertRoomForActive(await this.items.countActive());
        }
        return {
            name: input.name,
            holderUserId: input.holderUserId === undefined ? undefined : await this.holderOf(input.holderUserId),
            endedOn: input.endedOn,
            installmentMinor: input.installmentMinor,
            recurringSeriesId: await this.linkedSeriesOf(current, input.recurringSeriesId)
        };
    }

    private async informedValueOf(input: AddNetWorthValueInput): Promise<NetWorthValue> {
        const today: string = await this.timezones.todayInCompany();
        const valueDate: string = input.valueDate ?? today;
        assertInformedValue(input.valueMinor, valueDate, today);
        return { valueDate, valueMinor: input.valueMinor, installmentsLeft: input.installmentsLeft ?? null };
    }

    private async holderOf(requested: string | null | undefined): Promise<string | null> {
        if (requested === undefined || requested === null) {
            return null;
        }
        return (await this.members.requireActive(requested)).userId;
    }

    private async require(id: string): Promise<NetWorthItem> {
        return this.found(id, await this.items.findById(id));
    }

    private found(id: string, item: NetWorthItem | null): NetWorthItem {
        if (item === null) {
            throw new NetWorthItemNotFoundError(id);
        }
        return item;
    }
}
