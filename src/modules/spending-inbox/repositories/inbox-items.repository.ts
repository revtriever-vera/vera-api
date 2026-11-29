import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareTenantRepository } from '../../../core/database/repositories/bare-tenant.repository';
import { InboxItem, ItemStatus, NewInboxItem } from '../domain/spending-inbox.types';

type CreateItemData = Omit<NewInboxItem, 'companyId' | 'createdAt' | 'updatedAt'>;

export type StatusPatch = Pick<NewInboxItem, 'status' | 'statusReason' | 'updatedAt'>;

export type ReleasePatch = Pick<NewInboxItem, 'status' | 'senderStatus' | 'updatedAt'>;

export type ConfirmPatch = Pick<NewInboxItem, 'status' | 'statusReason' | 'confirmedAt' | 'updatedAt'>;

@Injectable()
export class InboxItemsRepository extends BareTenantRepository<'InboxItems'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'InboxItems');
    }

    public async createIfNew(data: CreateItemData): Promise<InboxItem | null> {
        const row: InboxItem | undefined = await this.insertBuilder()
            .values({ ...data, companyId: this.companyId })
            .onConflict((conflict) => conflict.columns(['companyId', 'messageId']).doNothing())
            .returningAll()
            .executeTakeFirst();
        return row ?? null;
    }

    public async lockDailyQuota(): Promise<void> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa os recebimentos de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${'spending-inbox:' + this.companyId}))`.execute(this.db);
    }

    public async findByMessageId(messageId: string): Promise<InboxItem | null> {
        return this.findOne({ messageId });
    }

    public async countCreatedSince(since: Date): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((eb) => eb.fn.countAll().as('total'))
            .where('createdAt', '>=', since)
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async listOpen(now: Date, limit: number, statuses: readonly ItemStatus[]): Promise<InboxItem[]> {
        return this.findMany(
            { expiresAt: { '>': now }, status: [...statuses] },
            { limit, orderBy: [{ property: 'createdAt', direction: 'desc' }] }
        );
    }

    public async countOpen(now: Date, statuses: readonly ItemStatus[]): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((eb) => eb.fn.countAll().as('total'))
            .where('expiresAt', '>', now)
            .where('status', 'in', [...statuses])
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async releaseFrom(fromEmail: string, patch: ReleasePatch, from: ItemStatus, now: Date): Promise<InboxItem[]> {
        return this.updateManyRows({ fromEmail, status: from, expiresAt: { '>': now } }, patch);
    }

    public async markConfirmed(id: string, patch: ConfirmPatch, from: ItemStatus): Promise<InboxItem | null> {
        const rows: InboxItem[] = await this.updateManyRows({ id, status: from }, patch);
        return rows[0] ?? null;
    }

    public async removeById(id: string): Promise<number> {
        return this.hardDeleteWhere({ id }, 1);
    }

    public async changeStatus(id: string, patch: StatusPatch, from: readonly ItemStatus[]): Promise<InboxItem | null> {
        const rows: InboxItem[] = await this.updateManyRows({ id, status: [...from] }, patch);
        return rows[0] ?? null;
    }

    public async removeExpired(id: string, statuses: readonly ItemStatus[], now: Date): Promise<number> {
        return this.hardDeleteBefore('expiresAt', now, 1, { companyId: this.companyId, id, status: [...statuses] });
    }
}
