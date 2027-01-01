import { sanitizeLogoUrl } from '../domain/institution-logo-url';
import { MalvoUnavailableError } from '../ports/malvo-client.errors';
import { MalvoAccount, MalvoConnector, MalvoMerchant, MalvoParty, MalvoPaymentData, MalvoTransaction } from '../ports/malvo-client.port';
import { MalvoAccountResponse, MalvoConnectorResponse, MalvoTransactionResponse } from '../validation/malvo-responses.schemas';

type PartyResponse = NonNullable<NonNullable<MalvoTransactionResponse['paymentData']>['payer']>;
type ConnectorCredentialResponse = NonNullable<MalvoConnectorResponse['credentials']>[number];

const DEFAULT_STATUS: string = 'POSTED';
const DEFAULT_CURRENCY: string = 'BRL';
const RELATIVE_BASE: string = 'https://malvo.invalid';

function parseNextUrl(raw: string): URL {
    try {
        return new URL(raw, RELATIVE_BASE);
    } catch {
        throw new MalvoUnavailableError('format_invalid', null, null);
    }
}

export function extractAfterCursor(next: string | null | undefined): string | null {
    if (next === null || next === undefined) {
        return null;
    }
    const trimmed: string = next.trim();
    if (trimmed.length === 0) {
        throw new MalvoUnavailableError('format_invalid', null, null);
    }
    const after: string | null = parseNextUrl(trimmed).searchParams.get('after');
    if (after === null || after.trim().length === 0) {
        throw new MalvoUnavailableError('format_invalid', null, null);
    }
    return after;
}

function credentialNamesOf(credentials: MalvoConnectorResponse['credentials']): readonly string[] {
    return (credentials ?? []).map((credential: ConnectorCredentialResponse): string => (credential.name ?? '').trim().toLowerCase());
}

export function toConnector(entry: MalvoConnectorResponse): MalvoConnector {
    return {
        id: entry.id,
        name: entry.name,
        institutionLogoUrl: sanitizeLogoUrl(entry.imageUrl),
        country: (entry.country ?? '').trim().toUpperCase(),
        type: (entry.type ?? '').trim(),
        credentialNames: credentialNamesOf(entry.credentials),
        isSandbox: entry.isSandbox === true,
        healthStatus: entry.health?.status ?? null
    };
}

export function toAccount(account: MalvoAccountResponse): MalvoAccount {
    return {
        id: account.id,
        type: account.type,
        subtype: account.subtype ?? null,
        name: account.name,
        marketingName: account.marketingName ?? null,
        number: account.number ?? null,
        currencyCode: account.currencyCode
    };
}

function toParty(party: PartyResponse | null | undefined): MalvoParty | null {
    if (party === null || party === undefined) {
        return null;
    }
    return { name: party.name ?? null, documentNumber: party.documentNumber?.value ?? null };
}

function toPaymentData(data: MalvoTransactionResponse['paymentData']): MalvoPaymentData | null {
    if (data === null || data === undefined) {
        return null;
    }
    return { payer: toParty(data.payer), receiver: toParty(data.receiver) };
}

function toMerchant(merchant: MalvoTransactionResponse['merchant']): MalvoMerchant | null {
    if (merchant === null || merchant === undefined) {
        return null;
    }
    return { name: merchant.name ?? null, businessName: merchant.businessName ?? null, cnpj: merchant.cnpj ?? null };
}

function toAmounts(transaction: MalvoTransactionResponse): Pick<MalvoTransaction, 'amount' | 'currencyCode' | 'amountInAccountCurrency'> {
    return {
        amount: transaction.amount,
        currencyCode: transaction.currencyCode ?? DEFAULT_CURRENCY,
        amountInAccountCurrency: transaction.amountInAccountCurrency ?? null
    };
}

function toInstallments(transaction: MalvoTransactionResponse): Pick<MalvoTransaction, 'installmentNumber' | 'installmentTotal'> {
    return {
        installmentNumber: transaction.creditCardMetadata?.installmentNumber ?? null,
        installmentTotal: transaction.creditCardMetadata?.totalInstallments ?? null
    };
}

export function toTransaction(transaction: MalvoTransactionResponse, accountId: string): MalvoTransaction {
    return {
        id: transaction.id,
        accountId: transaction.accountId ?? accountId,
        date: transaction.date,
        description: transaction.description,
        descriptionRaw: transaction.descriptionRaw ?? null,
        status: transaction.status ?? DEFAULT_STATUS,
        categoryId: transaction.categoryId ?? null,
        paymentData: toPaymentData(transaction.paymentData),
        merchant: toMerchant(transaction.merchant),
        ...toAmounts(transaction),
        ...toInstallments(transaction)
    };
}
