import { describe, expect, it } from 'vitest';
import {
    commitBodySchema,
    csvMappingSchema,
    importCommitSchema,
    importRemovedSchema,
    modelCommitBodySchema,
    multipartBodyOf,
    previewBodySchema
} from './statement-import.schemas';

const MAPPING = {
    hasHeader: true,
    dateColumn: 0,
    descriptionColumn: 1,
    amountColumn: 2,
    dateFormat: 'dd/MM/yyyy',
    decimalSeparator: ',',
    invertSign: false
};

describe('csvMappingSchema', () => {
    it('aceita valor único ou o par débito e crédito, nunca os dois nem nenhum', () => {
        const pair = { ...MAPPING, amountColumn: undefined, debitColumn: 3, creditColumn: 4 };

        expect(csvMappingSchema.safeParse(MAPPING).success).toBe(true);
        expect(csvMappingSchema.safeParse(pair).success).toBe(true);
        expect(csvMappingSchema.safeParse({ ...MAPPING, debitColumn: 3, creditColumn: 4 }).success).toBe(false);
        expect(csvMappingSchema.safeParse({ ...MAPPING, amountColumn: undefined }).success).toBe(false);
        expect(csvMappingSchema.safeParse({ ...MAPPING, debitColumn: 3 }).success).toBe(false);
    });

    it('recusa campo desconhecido, índice negativo e formato fora da lista', () => {
        expect(csvMappingSchema.safeParse({ ...MAPPING, extra: 1 }).success).toBe(false);
        expect(csvMappingSchema.safeParse({ ...MAPPING, dateColumn: -1 }).success).toBe(false);
        expect(csvMappingSchema.safeParse({ ...MAPPING, dateFormat: 'yyyy/MM/dd' }).success).toBe(false);
    });
});

describe('previewBodySchema', () => {
    it('converte o mapping de texto JSON e recusa o que não é JSON', () => {
        const parsed = previewBodySchema.safeParse({ mapping: JSON.stringify(MAPPING) });

        expect(parsed.success && parsed.data.mapping?.dateColumn).toBe(0);
        expect(previewBodySchema.safeParse({ mapping: 'não é json' }).success).toBe(false);
        expect(previewBodySchema.safeParse({ mapping: '"texto"' }).success).toBe(false);
        expect(previewBodySchema.safeParse({}).success).toBe(true);
    });
});

describe('commitBodySchema', () => {
    const ID = '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e';

    it('aceita o identificador da importação substituída no multipart e exige UUID', () => {
        const input = { newAccountName: 'Nova', newAccountKind: 'checking', replacesImportId: ID };
        expect(commitBodySchema.parse(input)).toEqual(input);
        expect(commitBodySchema.safeParse({ replacesImportId: 'inválido' }).success).toBe(false);
        expect(multipartBodyOf(commitBodySchema)).toMatchObject({ properties: { replacesImportId: { type: 'string', format: 'uuid' } } });
    });

    it('aceita conta existente, conta nova ou envio sem conta e sem formato', () => {
        expect(commitBodySchema.safeParse({ format: 'ofx', accountId: ID }).success).toBe(true);
        expect(commitBodySchema.safeParse({ format: 'ofx', newAccountName: 'N', newAccountKind: 'checking' }).success).toBe(true);
        expect(commitBodySchema.safeParse({ format: 'ofx' }).success).toBe(true);
        expect(commitBodySchema.safeParse({}).success).toBe(true);
        expect(modelCommitBodySchema.safeParse({ previewId: ID }).success).toBe(true);
    });

    it('recusa as duas formas juntas, instituição solta e conta nova incompleta', () => {
        expect(commitBodySchema.safeParse({ format: 'ofx', accountId: ID, newAccountName: 'N', newAccountKind: 'checking' }).success).toBe(
            false
        );
        expect(commitBodySchema.safeParse({ format: 'ofx', newAccountKind: 'checking' }).success).toBe(false);
        expect(commitBodySchema.safeParse({ format: 'ofx', newAccountInstitution: 'Itaú' }).success).toBe(false);
        expect(commitBodySchema.safeParse({ format: 'ofx', accountId: ID, newAccountInstitution: 'Itaú' }).success).toBe(false);
        expect(modelCommitBodySchema.safeParse({ previewId: ID, newAccountName: 'N' }).success).toBe(false);
    });
});

describe('multipartBodyOf', () => {
    it('acrescenta o campo file binário e o torna obrigatório', () => {
        const body = multipartBodyOf(previewBodySchema) as { properties: Record<string, { format?: string }>; required: string[] };

        expect(body.properties['file']?.format).toBe('binary');
        expect(body.required).toContain('file');
        expect(Object.keys(body.properties)).toEqual(expect.arrayContaining(['format', 'mapping']));
    });
});

describe('importCommitSchema', () => {
    it('aceita mais de 50 lançamentos parecidos sem limitar a lista', () => {
        const id = '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e';
        const similar = Array.from({ length: 60 }, (_, index: number) => ({
            transactionId: id,
            existingTransactionId: id,
            date: '2026-09-10',
            amountMinor: -1500,
            description: `Nova ${String(index)}`,
            existingDate: '2026-09-10',
            existingDescription: `Antiga ${String(index)}`
        }));
        const parsed = importCommitSchema.safeParse({
            id,
            accountId: id,
            accountName: 'Nubank',
            format: 'ofx',
            channel: 'upload',
            fileName: 'extrato.ofx',
            rows: 60,
            monthCounts: { '2026-09': 60 },
            inserted: 60,
            updated: 0,
            duplicates: 0,
            rejected: 0,
            periodStart: '2026-09-10',
            periodEnd: '2026-09-10',
            status: 'completed',
            createdAt: '2026-10-12T10:00:00.000Z',
            rejections: [],
            similar
        });

        expect(parsed.success).toBe(true);
        expect(parsed.success ? parsed.data.similar : []).toHaveLength(60);
    });
});

describe('importRemovedSchema', () => {
    it('aceita contagens de removidas, restauradas e lista de ids ignorados', () => {
        const id = '0199c3a0-2222-7c52-9d0e-3f6a1b2c4d5e';

        expect(importRemovedSchema.safeParse({ removed: 2, restored: 1, skipped: [id] }).success).toBe(true);
        expect(importRemovedSchema.safeParse({ removed: 2, restored: 0, skipped: ['nao-uuid'] }).success).toBe(false);
        expect(importRemovedSchema.safeParse({ removed: 2 }).success).toBe(false);
    });
});
