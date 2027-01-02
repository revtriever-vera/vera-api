import logos from '../data/bank-logos.json';

export const INSTITUTION_LOGO_PATH_PREFIX: string = '/spending/institution-logos/';

interface BankBrand {
    readonly name: string;
    readonly file: keyof typeof logos;
}

const BRANDS: ReadonlyMap<string, BankBrand> = new Map<string, BankBrand>([
    ['banco-do-brasil', { name: 'Banco do Brasil', file: 'bb.svg' }],
    ['bradesco', { name: 'Bradesco', file: 'bradesco.png' }],
    ['c6-bank', { name: 'C6 Bank', file: 'c6.svg' }],
    ['caixa-economica-federal', { name: 'Caixa', file: 'caixa.svg' }],
    ['banco-inter', { name: 'Inter', file: 'inter.svg' }],
    ['itau-unibanco', { name: 'Itaú', file: 'itau.svg' }],
    ['nu-financeira', { name: 'Nubank', file: 'nubank.svg' }],
    ['santander', { name: 'Santander', file: 'santander.svg' }]
]);

export interface BankLogoImage {
    readonly content: Buffer;
    readonly contentType: string;
}

export function bankDisplayName(bank: { readonly id: string; readonly name: string }): string {
    return BRANDS.get(bank.id)?.name ?? bank.name;
}

export function localLogoPath(issuerId: string | null): string | null {
    return issuerId !== null && BRANDS.has(issuerId) ? INSTITUTION_LOGO_PATH_PREFIX + issuerId : null;
}

export function localLogo(issuerId: string): BankLogoImage | null {
    const brand: BankBrand | undefined = BRANDS.get(issuerId);
    if (brand === undefined) {
        return null;
    }
    const data: string = logos[brand.file];
    return brand.file.endsWith('.png')
        ? { content: Buffer.from(data, 'base64'), contentType: 'image/png' }
        : { content: Buffer.from(data), contentType: 'image/svg+xml' };
}
