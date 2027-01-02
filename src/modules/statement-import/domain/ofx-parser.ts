import { bankNameOf } from './bank-institutions';
import { OfxToken, tokenizeOfx } from './ofx-tokenizer';
import { RowDraft, statementOf } from './parsed-statement';
import { InvalidFileError, TooManyRowsError } from './statement-import.errors';
import {
    AccountHint,
    DEFAULT_CURRENCY,
    DESCRIPTION_MAX_LENGTH,
    EXTERNAL_ID_MAX_LENGTH,
    IMPORT_FORMATS,
    INVALID_FILE_REASONS,
    MAX_RAW_RECORDS,
    MAX_VALID_ROWS,
    NewAccountKind,
    ParsedStatement,
    StatementDeclaration
} from './statement-import.types';
import { clip, joinDescription, lastDigits, parseAmountMinor, parseOfxDate } from './statement-values';

const TRANSACTION_FIELDS: ReadonlySet<string> = new Set<string>(['DTPOSTED', 'TRNAMT', 'FITID', 'NAME', 'MEMO']);
const HEADER_FIELDS: ReadonlySet<string> = new Set<string>(['CURDEF', 'ACCTID', 'ACCTTYPE', 'BANKID', 'FID', 'ORG']);
const PERIOD_FIELDS: ReadonlySet<string> = new Set<string>(['DTSTART', 'DTEND']);
const BALANCE_FIELDS: ReadonlySet<string> = new Set<string>(['BALAMT', 'DTASOF']);
const CREDIT_CARD_TAGS: ReadonlySet<string> = new Set<string>(['CCACCTFROM', 'CCSTMTRS', 'CREDITCARDMSGSRSV1']);
const CURRENCY_CODE: RegExp = /^[A-Z]{3}$/;
const INSTITUTION_MAX_LENGTH: number = 60;
const LAST_DIGITS: number = 4;

interface OfxDraft {
    readonly line: number;
    readonly fields: Map<string, string>;
}

interface OfxDocument {
    readonly rootSeen: boolean;
    readonly creditCard: boolean;
    readonly header: ReadonlyMap<string, string>;
    readonly drafts: readonly OfxDraft[];
}

class OfxAssembler {
    private readonly header: Map<string, string> = new Map<string, string>();
    private readonly drafts: OfxDraft[] = [];
    private current: OfxDraft | null = null;
    private inLedger: boolean = false;
    private inList: boolean = false;
    private rootSeen: boolean = false;
    private creditCard: boolean = false;

    public feed(token: OfxToken): void {
        if (token.kind === 'close') {
            this.onClose(token);
            return;
        }
        this.rootSeen = this.rootSeen || token.name === 'OFX';
        this.creditCard = this.creditCard || CREDIT_CARD_TAGS.has(token.name);
        if (token.name === 'STMTTRN') {
            this.closeTransaction();
            this.current = { line: token.line, fields: new Map<string, string>() };
            return;
        }
        this.openSection(token.name);
        this.assign(token);
    }

    public document(): OfxDocument {
        this.closeTransaction();
        return { rootSeen: this.rootSeen, creditCard: this.creditCard, header: this.header, drafts: this.drafts };
    }

    private openSection(name: string): void {
        if (name === 'BANKTRANLIST') {
            this.inList = true;
        }
        if (name === 'LEDGERBAL' || name === 'AVAILBAL') {
            this.closeTransaction();
            this.inList = false;
            this.inLedger = name === 'LEDGERBAL';
        }
    }

    private onClose(token: OfxToken): void {
        if (token.name === 'LEDGERBAL') {
            this.inLedger = false;
        }
        if (token.name === 'BANKTRANLIST') {
            this.inList = false;
        }
        if (token.name === 'STMTTRN' || token.name === 'BANKTRANLIST') {
            this.closeTransaction();
        }
    }

    private closeTransaction(): void {
        if (this.current === null) {
            return;
        }
        this.drafts.push(this.current);
        this.current = null;
        if (this.drafts.length > MAX_RAW_RECORDS) {
            throw new TooManyRowsError(MAX_VALID_ROWS);
        }
    }

    private assign(token: OfxToken): void {
        const target: Map<string, string> = this.current?.fields ?? this.header;
        if (token.value !== '' && this.accepts(token.name) && !target.has(token.name)) {
            target.set(token.name, token.value);
        }
    }

    private accepts(name: string): boolean {
        if (this.current !== null) {
            return TRANSACTION_FIELDS.has(name);
        }
        return HEADER_FIELDS.has(name) || (this.inList && PERIOD_FIELDS.has(name)) || (this.inLedger && BALANCE_FIELDS.has(name));
    }
}

function declarationOf(header: ReadonlyMap<string, string>, currency: string): StatementDeclaration {
    const start: string | null = parseOfxDate(header.get('DTSTART') ?? '');
    const end: string | null = parseOfxDate(header.get('DTEND') ?? '');
    const valid: boolean = start !== null && end !== null && start <= end;
    const balance: number | null = parseAmountMinor(header.get('BALAMT') ?? '', 'auto', currency);
    return {
        declaredPeriodStart: valid ? start : null,
        declaredPeriodEnd: valid ? end : null,
        ledgerBalanceMinor: balance,
        ledgerBalanceDate: balance === null ? null : parseOfxDate(header.get('DTASOF') ?? '')
    };
}

function currencyOf(header: ReadonlyMap<string, string>): string | null {
    const code: string = (header.get('CURDEF') ?? '').toUpperCase();
    return CURRENCY_CODE.test(code) ? code : null;
}

function hintOf(header: ReadonlyMap<string, string>): AccountHint | null {
    const organization: string | undefined = header.get('ORG');
    const institution: string | null =
        bankNameOf(header.get('BANKID') ?? header.get('FID')) ??
        (organization === undefined ? null : clip(organization, INSTITUTION_MAX_LENGTH));
    const numberLast4: string | null = lastDigits(header.get('ACCTID'), LAST_DIGITS);
    return institution === null && numberLast4 === null ? null : { institution, numberLast4 };
}

function identifierOf(fitid: string | undefined): string | null {
    return fitid === undefined || fitid.length > EXTERNAL_ID_MAX_LENGTH ? null : `ofx:${fitid}`;
}

function draftOf(entry: OfxDraft, currency: string): RowDraft {
    const dated: string | undefined = entry.fields.get('DTPOSTED');
    const amount: string | undefined = entry.fields.get('TRNAMT');
    return {
        line: entry.line,
        date: dated === undefined ? null : parseOfxDate(dated),
        amountMinor: amount === undefined ? null : parseAmountMinor(amount, 'auto', currency),
        description: joinDescription(entry.fields.get('NAME') ?? '', entry.fields.get('MEMO') ?? '', DESCRIPTION_MAX_LENGTH),
        externalId: identifierOf(entry.fields.get('FITID'))
    };
}

function accountKindOf(document: OfxDocument): NewAccountKind | null {
    if (document.creditCard) {
        return 'credit_card';
    }
    const type: string = (document.header.get('ACCTTYPE') ?? '').toUpperCase();
    if (type === 'CHECKING') {
        return 'checking';
    }
    return type === 'SAVINGS' ? 'savings' : null;
}

export function parseOfx(text: string, currency: string | null): ParsedStatement {
    const assembler: OfxAssembler = new OfxAssembler();
    for (const token of tokenizeOfx(text)) {
        assembler.feed(token);
    }
    const document: OfxDocument = assembler.document();
    if (!document.rootSeen) {
        throw new InvalidFileError(INVALID_FILE_REASONS.malformed);
    }
    const declared: string | null = currencyOf(document.header);
    const effective: string = currency ?? declared ?? DEFAULT_CURRENCY;
    const statement: ParsedStatement = statementOf(
        IMPORT_FORMATS.ofx,
        document.drafts.map((entry: OfxDraft): RowDraft => draftOf(entry, effective)),
        { currency: declared, accountHint: hintOf(document.header), accountKind: accountKindOf(document) }
    );
    return { ...statement, declaration: declarationOf(document.header, effective) };
}
