import { expect } from 'vitest';
import { AiConsentService } from '../../../src/modules/ai-assistant/services/ai-consent.service';
import { Account, AllocationHarness } from './allocation-harness';

export async function setNewVera(harness: AllocationHarness, account: Account, enabled: boolean): Promise<void> {
    await harness.pg.query('UPDATE "Companies" SET "newVeraEnabled" = $1 WHERE "id" = $2', [enabled, account.company.id]);
}

export async function allowModel(harness: AllocationHarness, account: Account): Promise<void> {
    const response = await harness.call(account.token, 'PUT', '/ai/consent', { noticeVersion: 2, source: 'privacy_settings' });
    expect(response).toMatchObject({ status: 200, body: { acceptedNoticeVersion: 2, unified: { granted: true } } });
}

export async function grantAfterCap(harness: AllocationHarness, account: Account): Promise<void> {
    await setNewVera(harness, account, true);
    await harness.pg.query(
        `INSERT INTO "PaidUsageEntries" ("id","companyId","period","feature","task","referenceId","costMicros","outcome")
         VALUES ($1,$2,to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'),'ai','summary_month','seed',100000000,'answered')`,
        [crypto.randomUUID(), account.company.id]
    );
    const consent: AiConsentService = harness.app.get(AiConsentService, { strict: false });
    await harness.inCompany(account.company.id, async () => consent.accept({ noticeVersion: 2, source: 'privacy_settings' }));
}
