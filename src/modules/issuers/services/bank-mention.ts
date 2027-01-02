import institutions from '../data/institutions.json';
import { normalizeSearchText } from '../domain/issuer-search';

type Institution = (typeof institutions)[number];

function words(text: string): string {
    const plain: string = normalizeSearchText(text)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    return ` ${plain} `;
}

const BANKS: readonly [string, string][] = institutions
    .filter((issuer: Institution): boolean => issuer.kind === 'bank')
    .flatMap((issuer: Institution): [string, string][] =>
        [issuer.name, ...issuer.aliases].map((name: string): [string, string] => [words(name), issuer.id])
    );

export function bankMention(text: string): string | undefined {
    const description: string = words(text);
    return (
        BANKS.find(([name]: [string, string]): boolean => description.includes(name))?.[1] ??
        /\b(?:mercado pago|sicoob|sicredi|banco [a-z]+)\b/.exec(description)?.[0]
    );
}
