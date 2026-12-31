import { DateUtil } from '../../../shared/utils/date.util';
import { decimalStringOf, toMinor } from '../../../shared/utils/decimal.util';
import { IngestionBatch } from '../../transactions/services/transaction-ingestion.service';
import { MalvoMerchant, MalvoParty, MalvoTransaction } from '../ports/malvo-client.port';
import { addMonthsClamped, isDateOnly } from './date-math';

export type IncomingTransaction = IngestionBatch['items'][number];

export const MALVO_CREDIT_SIGN: number = -1;
export const MALVO_POSTED_STATUS: string = 'POSTED';
export const MALVO_EXTERNAL_PREFIX: string = 'malvo:';

const DESCRIPTION_MAX_LENGTH: number = 200;
const NON_DIGITS: RegExp = /\D/g;

export interface TransactionMappingContext {
    readonly currency: string;
    readonly credit: boolean;
    readonly shiftInstallmentDates: boolean;
}

export interface MappedTransactions {
    readonly items: IncomingTransaction[];
    readonly skippedPending: number;
    readonly oldestPendingDate: string | null;
}

export function earlierDate(left: string | null, right: string | null): string | null {
    if (left === null) {
        return right;
    }
    if (right === null) {
        return left;
    }
    return left < right ? left : right;
}

interface Counterparty {
    readonly name: string | null;
    readonly document: string | null;
}

function blankToNull(value: string | null | undefined): string | null {
    const trimmed: string = (value ?? '').trim();
    return trimmed.length === 0 ? null : trimmed;
}

function digitsOrNull(value: string | null | undefined): string | null {
    const digits: string = (value ?? '').replaceAll(NON_DIGITS, '');
    return digits.length === 0 ? null : digits;
}

export function amountMinorOf(transaction: MalvoTransaction, context: TransactionMappingContext): number {
    const value: number = transaction.amountInAccountCurrency ?? transaction.amount;
    const minor: number = toMinor(decimalStringOf(value), context.currency);
    return context.credit ? minor * MALVO_CREDIT_SIGN : minor;
}

export function localDateOf(instant: string): string {
    if (isDateOnly(instant)) {
        return instant;
    }
    const parsed: Date = new Date(instant);
    return Number.isNaN(parsed.getTime()) ? instant : DateUtil.localDateIn(DateUtil.BRAZIL_TIMEZONE, parsed);
}

function dateOf(transaction: MalvoTransaction, context: TransactionMappingContext): string {
    const date: string = localDateOf(transaction.date);
    const shift: number = (transaction.installmentNumber ?? 1) - 1;
    return context.shiftInstallmentDates && shift > 0 ? addMonthsClamped(date, shift) : date;
}

function partyOf(transaction: MalvoTransaction, outgoing: boolean): MalvoParty | null {
    const party: MalvoParty | null | undefined = outgoing ? transaction.paymentData?.receiver : transaction.paymentData?.payer;
    return party ?? null;
}

function merchantOf(merchant: MalvoMerchant | null): Counterparty {
    return {
        name: blankToNull(merchant?.businessName) ?? blankToNull(merchant?.name),
        document: digitsOrNull(merchant?.cnpj)
    };
}

function counterpartyOf(transaction: MalvoTransaction, outgoing: boolean): Counterparty {
    const party: MalvoParty | null = partyOf(transaction, outgoing);
    if (party !== null && (blankToNull(party.name) !== null || digitsOrNull(party.documentNumber) !== null)) {
        return { name: blankToNull(party.name), document: digitsOrNull(party.documentNumber) };
    }
    return merchantOf(transaction.merchant);
}

export function mapTransaction(transaction: MalvoTransaction, context: TransactionMappingContext): IncomingTransaction {
    const amountMinor: number = amountMinorOf(transaction, context);
    const counterparty: Counterparty = counterpartyOf(transaction, amountMinor < 0);
    return {
        externalId: `${MALVO_EXTERNAL_PREFIX}${transaction.id}`,
        date: dateOf(transaction, context),
        amountMinor,
        currency: context.currency,
        description: (blankToNull(transaction.descriptionRaw) ?? transaction.description).slice(0, DESCRIPTION_MAX_LENGTH),
        counterpartyName: counterparty.name,
        counterpartyDocument: counterparty.document,
        providerCategoryId: transaction.categoryId,
        installmentNumber: transaction.installmentNumber,
        installmentTotal: transaction.installmentTotal
    };
}

function oldestPendingDateOf(transactions: readonly MalvoTransaction[]): string | null {
    let oldest: string | null = null;
    for (const transaction of transactions) {
        if (transaction.status === MALVO_POSTED_STATUS) {
            continue;
        }
        const date: string = localDateOf(transaction.date);
        if (isDateOnly(date)) {
            oldest = earlierDate(oldest, date);
        }
    }
    return oldest;
}

export function mapTransactions(transactions: readonly MalvoTransaction[], context: TransactionMappingContext): MappedTransactions {
    const posted: MalvoTransaction[] = transactions.filter(
        (transaction: MalvoTransaction): boolean => transaction.status === MALVO_POSTED_STATUS
    );
    return {
        items: posted.map((transaction: MalvoTransaction): IncomingTransaction => mapTransaction(transaction, context)),
        skippedPending: transactions.length - posted.length,
        oldestPendingDate: oldestPendingDateOf(transactions)
    };
}
