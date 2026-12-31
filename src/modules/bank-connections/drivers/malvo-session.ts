const REDACTED: string = '[redacted]';

export interface MalvoCredentialsPair {
    readonly clientId: string;
    readonly clientSecret: string;
}

export class MalvoSession {
    readonly #apiKey: string;

    public constructor(apiKey: string) {
        this.#apiKey = apiKey;
    }

    public headerValue(): string {
        return this.#apiKey;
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

export class MalvoCredentialsPlain {
    readonly #clientId: string;
    readonly #clientSecret: string;

    public constructor(clientId: string, clientSecret: string) {
        this.#clientId = clientId;
        this.#clientSecret = clientSecret;
    }

    public pair(): MalvoCredentialsPair {
        return { clientId: this.#clientId, clientSecret: this.#clientSecret };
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
