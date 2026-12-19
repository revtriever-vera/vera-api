import { Injectable } from '@nestjs/common';
import { DatabaseClient } from '../../../core/database/database.client';
import { BareGlobalRepository } from '../../../core/database/repositories/bare-global.repository';
import { LoginCode, NewLoginCode } from '../domain/identity.types';

export type LoginCodeIssue = Pick<NewLoginCode, 'id' | 'emailHash' | 'codeHash' | 'issuedAt' | 'expiresAt'>;

const ERASE_BATCH: number = 500;
const PURGE_BATCH: number = 100;

@Injectable()
export class LoginCodesRepository extends BareGlobalRepository<'LoginCodes'> {
    public constructor(database: DatabaseClient) {
        super(database, 'LoginCodes');
    }

    public async findByEmailHash(emailHash: string): Promise<LoginCode | null> {
        return this.findOne({ emailHash });
    }

    public async lockByEmailHash(emailHash: string): Promise<LoginCode | null> {
        const row: LoginCode | undefined = await this.selectScoped()
            .selectAll()
            .where('emailHash', '=', emailHash)
            .forUpdate()
            .executeTakeFirst();
        return row ?? null;
    }

    public async issueUnlessCoolingDown(values: LoginCodeIssue, cooldownBoundary: Date): Promise<boolean> {
        const row: { id: string } | undefined = await this.insertBuilder()
            .values({ ...values, attempts: 0 })
            .onConflict((conflict) =>
                conflict
                    .column('emailHash')
                    .doUpdateSet({
                        id: values.id,
                        codeHash: values.codeHash,
                        attempts: 0,
                        issuedAt: values.issuedAt,
                        expiresAt: values.expiresAt,
                        updatedAt: values.issuedAt
                    })
                    .where('LoginCodes.issuedAt', '<=', cooldownBoundary)
            )
            .returning('id')
            .executeTakeFirst();
        return row !== undefined;
    }

    public async consume(locked: LoginCode): Promise<boolean> {
        return (await this.hardDeleteWhere({ id: locked.id, codeHash: locked.codeHash }, 1)) > 0;
    }

    public async restore(consumed: LoginCode): Promise<void> {
        await this.insertBuilder()
            .values({
                id: consumed.id,
                emailHash: consumed.emailHash,
                codeHash: consumed.codeHash,
                attempts: consumed.attempts,
                issuedAt: consumed.issuedAt,
                expiresAt: consumed.expiresAt
            })
            .onConflict((conflict) => conflict.doNothing())
            .execute();
    }

    public async countFailure(locked: LoginCode, now: Date): Promise<number> {
        const updated: LoginCode | null = await this.updateRow(locked.id, { attempts: locked.attempts + 1, updatedAt: now });
        return updated?.attempts ?? locked.attempts + 1;
    }

    public async deleteExpired(now: Date): Promise<number> {
        return this.hardDeleteBefore('expiresAt', now, PURGE_BATCH);
    }

    public async eraseByEmailHashes(emailHashes: readonly string[]): Promise<number> {
        if (emailHashes.length === 0) {
            return 0;
        }
        return this.hardDeleteWhere({ emailHash: [...emailHashes] }, ERASE_BATCH);
    }
}
