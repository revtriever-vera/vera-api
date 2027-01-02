import { Injectable } from '@nestjs/common';
import { AppContext } from '../../../core/context/app-context.port';
import { DatabaseClient } from '../../../core/database/database.client';
import { TenantRepository } from '../../../core/database/repositories/tenant.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import {
    ACCOUNT_KINDS,
    ACCOUNT_LIST_LIMIT,
    COMPANY_LOCK_PREFIX,
    FinancialAccount,
    NewFinancialAccount
} from '../domain/transactions.types';

type CreateAccountData = Pick<NewFinancialAccount, 'kind' | 'name' | 'institutionName' | 'numberLast4' | 'currency' | 'isSample'>;
type CashAccountData = Pick<NewFinancialAccount, 'name' | 'currency'>;
type UpsertProviderData = Pick<
    NewFinancialAccount,
    'kind' | 'name' | 'institutionName' | 'institutionLogoUrl' | 'numberLast4' | 'currency' | 'provider' | 'externalId' | 'isSample'
>;

@Injectable()
export class FinancialAccountsRepository extends TenantRepository<'FinancialAccounts'> {
    public constructor(database: DatabaseClient, context: AppContext) {
        super(database, context, 'FinancialAccounts');
    }

    public async create(data: CreateAccountData): Promise<FinancialAccount> {
        return this.createRow({ id: IdUtil.newId(), companyId: this.companyId, ...data });
    }

    public async upsertProvider(data: UpsertProviderData): Promise<FinancialAccount> {
        return this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, ...data })
            .onConflict((conflict) =>
                conflict
                    .columns(['companyId', 'provider', 'externalId'])
                    .where('externalId', 'is not', null)
                    .where('deletedAt', 'is', null)
                    .doUpdateSet({
                        kind: data.kind,
                        institutionName: data.institutionName ?? null,
                        institutionLogoUrl: data.institutionLogoUrl ?? null,
                        numberLast4: data.numberLast4 ?? null,
                        currency: data.currency,
                        updatedAt: new Date()
                    })
            )
            .returningAll()
            .executeTakeFirstOrThrow();
    }

    public async findCash(): Promise<FinancialAccount | null> {
        return this.findOne({ kind: ACCOUNT_KINDS.cash });
    }

    public async insertCashIfAbsent(data: CashAccountData): Promise<void> {
        await this.insertBuilder()
            .values({ id: IdUtil.newId(), companyId: this.companyId, kind: ACCOUNT_KINDS.cash, isSample: false, ...data })
            .onConflict((conflict) =>
                conflict.column('companyId').where('kind', '=', ACCOUNT_KINDS.cash).where('deletedAt', 'is', null).doNothing()
            )
            .execute();
    }

    public async findByProvider(provider: string, externalId: string): Promise<FinancialAccount | null> {
        return this.findOne({ provider, externalId });
    }

    public async findByIds(ids: readonly string[]): Promise<FinancialAccount[]> {
        return this.findManyWhereIn('id', ids);
    }

    public async listAll(): Promise<FinancialAccount[]> {
        return this.findMany({}, { limit: ACCOUNT_LIST_LIMIT, orderBy: [{ property: 'createdAt', direction: 'asc' }] });
    }

    public async countActive(): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((builder) => builder.fn.countAll().as('total'))
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async lockCompany(): Promise<void> {
        // eslint-disable-next-line local/repository-escape -- o advisory lock não tem linha nem tabela: serializa a resolução e criação de contas de uma company
        await this.rawSql`SELECT pg_advisory_xact_lock(hashtext(${COMPANY_LOCK_PREFIX + this.companyId}))`.execute(this.db);
    }

    public async lockById(id: string): Promise<FinancialAccount | null> {
        const row: FinancialAccount | undefined = await this.selectScoped().selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
        return row ?? null;
    }

    public async fillNumberLast4(id: string, numberLast4: string): Promise<FinancialAccount | null> {
        const updated: FinancialAccount[] = await this.updateManyRows({ id, numberLast4: null }, { numberLast4 });
        return updated[0] ?? null;
    }

    public async clearNumberLast4If(id: string, numberLast4: string): Promise<boolean> {
        const updated: FinancialAccount[] = await this.updateManyRows({ id, numberLast4 }, { numberLast4: null });
        return updated.length > 0;
    }

    public async rename(id: string, name: string): Promise<FinancialAccount | null> {
        return this.updateRow(id, { name });
    }

    public async markReal(ids: readonly string[]): Promise<FinancialAccount[]> {
        return this.updateManyRows({ id: [...ids] }, { isSample: false });
    }

    public async softDeleteMany(ids: readonly string[]): Promise<FinancialAccount[]> {
        return this.updateManyRows({ id: [...ids] }, { deletedAt: new Date() });
    }
}
