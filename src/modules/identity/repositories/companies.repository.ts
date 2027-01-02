import { Injectable } from '@nestjs/common';
import { DatabaseClient } from '../../../core/database/database.client';
import { GlobalRepository } from '../../../core/database/repositories/global.repository';
import { IdUtil } from '../../../shared/utils/id.util';
import { Page } from '../../../shared/pagination/pagination.types';
import { Company, NewCompany } from '../domain/identity.types';

const NAME_FIELDS: readonly string[] = ['name'];
const HARD_DELETE_BATCH: number = 10;

type CreateCompanyData = Pick<NewCompany, 'name'> & Partial<Pick<NewCompany, 'locale' | 'timezone' | 'isPlatform'>>;
type ModulesData = Required<Pick<NewCompany, 'portfolioModuleEnabled' | 'spendingModuleEnabled'>>;

@Injectable()
export class CompaniesRepository extends GlobalRepository<'Companies'> {
    public constructor(database: DatabaseClient) {
        super(database, 'Companies');
    }

    public async create(data: CreateCompanyData): Promise<Company> {
        return this.createRow({ id: IdUtil.newId(), ...data });
    }

    public async findPlatform(): Promise<Company | null> {
        return this.findOne({ isPlatform: true });
    }

    public async pageCustomers(page: number, pageSize: number, searchText: string | undefined): Promise<Page<Company>> {
        return this.findAllPaginated({
            page,
            pageSize,
            where: { isPlatform: false },
            searchText,
            searchFields: NAME_FIELDS,
            orderBy: [{ property: 'createdAt', direction: 'desc' }]
        });
    }

    public async countCustomers(createdSince: Date | null): Promise<number> {
        const row: { total: string | number | bigint } | undefined = await this.selectScoped()
            .select((eb) => eb.fn.countAll().as('total'))
            .where('isPlatform', '=', false)
            .$if(createdSince !== null, (query) => query.where('createdAt', '>=', createdSince as Date))
            .executeTakeFirst();
        return Number(row?.total ?? 0);
    }

    public async lockById(id: string): Promise<Company | null> {
        const row: Company | undefined = await this.selectSkipConstraint()
            .selectAll()
            .where('id', '=', id)
            .where('deletedAt', 'is', null)
            .forNoKeyUpdate()
            .executeTakeFirst();
        return row ?? null;
    }

    public async lockForRemoval(id: string): Promise<Company | null> {
        const row: Company | undefined = await this.selectSkipConstraint().selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
        return row ?? null;
    }

    public async markTrialStarted(id: string, at: Date): Promise<boolean> {
        const rows: Company[] = await this.updateManyRows({ id, trialStartedAt: null }, { trialStartedAt: at, updatedAt: at });
        return rows.length > 0;
    }

    public async updateModules(id: string, modules: ModulesData): Promise<Company | null> {
        return this.updateRow(id, { ...modules, updatedAt: new Date() });
    }

    public async setNewVeraEnabled(id: string, enabled: boolean | null): Promise<Company | null> {
        return this.updateRow(id, { newVeraEnabled: enabled });
    }

    public async hardDeleteById(id: string): Promise<boolean> {
        return (await this.hardDeleteWhere({ id }, HARD_DELETE_BATCH)) > 0;
    }
}
