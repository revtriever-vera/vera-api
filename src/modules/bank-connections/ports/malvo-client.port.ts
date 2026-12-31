import type { MalvoCredentialsPlain, MalvoSession } from '../drivers/malvo-session';

export type { MalvoCredentialsPlain, MalvoSession };

export interface MalvoItem {
    readonly id: string;
    readonly clientUserId: string | null;
    readonly status: string;
    readonly executionStatus: string | null;
    readonly connectorName: string | null;
    readonly institutionLogoUrl: string | null;
    readonly lastUpdatedAt: Date | null;
    readonly consentExpiresAt: Date | null;
}

export interface MalvoAccount {
    readonly id: string;
    readonly type: string;
    readonly subtype: string | null;
    readonly name: string;
    readonly marketingName: string | null;
    readonly number: string | null;
    readonly currencyCode: string;
}

export interface MalvoParty {
    readonly name: string | null;
    readonly documentNumber: string | null;
}

export interface MalvoPaymentData {
    readonly payer: MalvoParty | null;
    readonly receiver: MalvoParty | null;
}

export interface MalvoMerchant {
    readonly name: string | null;
    readonly businessName: string | null;
    readonly cnpj: string | null;
}

export interface MalvoTransaction {
    readonly id: string;
    readonly accountId: string;
    readonly date: string;
    readonly description: string;
    readonly descriptionRaw: string | null;
    readonly amount: number;
    readonly currencyCode: string;
    readonly amountInAccountCurrency: number | null;
    readonly status: string;
    readonly categoryId: string | null;
    readonly paymentData: MalvoPaymentData | null;
    readonly merchant: MalvoMerchant | null;
    readonly installmentNumber: number | null;
    readonly installmentTotal: number | null;
}

export interface MalvoTransactionQuery {
    readonly accountId: string;
    readonly from: string;
    readonly to: string;
    readonly cursor: string | null;
}

export interface MalvoTransactionPage {
    readonly items: readonly MalvoTransaction[];
    readonly next: string | null;
}

export abstract class MalvoClientPort {
    public abstract authenticate(credentials: MalvoCredentialsPlain): Promise<MalvoSession>;
    public abstract getItem(session: MalvoSession, itemId: string): Promise<MalvoItem | null>;
    public abstract listAccounts(session: MalvoSession, itemId: string): Promise<readonly MalvoAccount[]>;
    public abstract listTransactions(session: MalvoSession, query: MalvoTransactionQuery): Promise<MalvoTransactionPage>;
}
