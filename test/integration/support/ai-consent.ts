import { expect } from 'vitest';
import { Account, AllocationHarness } from './allocation-harness';

export async function allowModel(harness: AllocationHarness, account: Account): Promise<Account> {
    const response = await harness.call(account.token, 'PUT', '/ai/consent', { noticeVersion: 2, source: 'privacy_settings' });
    expect(response).toMatchObject({ status: 200, body: { acceptedNoticeVersion: 2, unified: { granted: true } } });
    return account;
}
