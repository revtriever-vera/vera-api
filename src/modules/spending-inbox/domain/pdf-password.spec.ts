import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPasswordProtectedPdf } from './pdf-password';

const FIXTURES: string = join(__dirname, '../../../../test/fixtures/spending-inbox');

describe('isPasswordProtectedPdf', () => {
    it('reconhece o PDF que pede senha para abrir', async () => {
        await expect(isPasswordProtectedPdf(readFileSync(join(FIXTURES, 'fatura-com-senha.pdf')))).resolves.toBe(true);
    });

    it('o PDF só com senha de dono abre sem senha e não conta como protegido, nem o arquivo quebrado', async () => {
        await expect(isPasswordProtectedPdf(readFileSync(join(FIXTURES, 'fatura-sem-senha-protegida.pdf')))).resolves.toBe(false);
        await expect(isPasswordProtectedPdf(Buffer.from('%PDF-1.4\ntrailer<<>>\n%%EOF\n', 'latin1'))).resolves.toBe(false);
    });
});
