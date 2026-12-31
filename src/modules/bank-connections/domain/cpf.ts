import { InvalidCpfError } from './bank-connections.errors';

const REDACTED: string = '[redacted]';
const CPF_SHAPE: RegExp = /^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/;
const CPF_PUNCTUATION: RegExp = /[.-]/g;
const CPF_LENGTH: number = 11;
const FIRST_WEIGHTS: readonly number[] = [10, 9, 8, 7, 6, 5, 4, 3, 2];
const SECOND_WEIGHTS: readonly number[] = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
const MODULO: number = 11;
const MIN_REMAINDER: number = 2;

function checkDigit(digits: readonly number[], weights: readonly number[]): number {
    const sum: number = weights.reduce((total: number, weight: number, index: number): number => total + weight * (digits[index] ?? 0), 0);
    const remainder: number = sum % MODULO;
    return remainder < MIN_REMAINDER ? 0 : MODULO - remainder;
}

function hasValidCheckDigits(digits: readonly number[]): boolean {
    if (digits.length !== CPF_LENGTH || new Set<number>(digits).size <= 1) {
        return false;
    }
    return digits[9] === checkDigit(digits, FIRST_WEIGHTS) && digits[10] === checkDigit(digits, SECOND_WEIGHTS);
}

export class TaxpayerCpf {
    readonly #digits: string;

    private constructor(digits: string) {
        this.#digits = digits;
    }

    public static parse(raw: string): TaxpayerCpf {
        const trimmed: string = raw.trim();
        if (!CPF_SHAPE.test(trimmed)) {
            throw new InvalidCpfError();
        }
        const cleaned: string = trimmed.replaceAll(CPF_PUNCTUATION, '');
        const digits: number[] = Array.from(cleaned, (char: string): number => Number(char));
        if (!hasValidCheckDigits(digits)) {
            throw new InvalidCpfError();
        }
        return new TaxpayerCpf(cleaned);
    }

    public digits(): string {
        return this.#digits;
    }

    public toJSON(): string {
        return REDACTED;
    }

    public toString(): string {
        return REDACTED;
    }

    public [Symbol.for('nodejs.util.inspect.custom')](): string {
        return REDACTED;
    }
}
