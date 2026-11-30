import { Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentFeedRowQuery } from '../../src/modules/market-documents/domain/market-document-feed.types';
import { MarketDocumentRow } from '../../src/modules/market-documents/domain/market-documents.types';
import { MarketDocumentsRepository } from '../../src/modules/market-documents/repositories/market-documents.repository';
import { IdUtil } from '../../src/shared/utils/id.util';
import { likePattern } from '../../src/shared/utils/like.util';
import { createTestDatabase, inRollback, TestDatabase } from './support/test-database';

const HELD: string = IdUtil.newId();
const OTHER_HELD: string = IdUtil.newId();
const NOT_HELD: string = IdUtil.newId();
const CNPJ: string = '60872504000123';
const OTHER_CNPJ: string = '11728688000147';

interface Seed {
    readonly title: string;
    readonly at: string;
    readonly assetIds?: readonly string[];
    readonly cnpj?: string;
    readonly category?: string;
    readonly status?: string;
    readonly skipReason?: string | null;
    readonly summary?: { readonly text: string; readonly discard: boolean; readonly locale?: string };
}

describe('market documents feed page', () => {
    let database: TestDatabase;
    let repository: MarketDocumentsRepository;

    beforeAll(async () => {
        database = await createTestDatabase();
        repository = new MarketDocumentsRepository(database.client);
    });

    afterAll(async () => {
        await database.destroy();
    });

    async function seed(document: Seed): Promise<string> {
        const db: Kysely<unknown> = database.client.executor as unknown as Kysely<unknown>;
        const id: string = IdUtil.newId();
        await sql`INSERT INTO "MarketDocuments" (id, source, "externalId", "issuerCnpj", "assetIds", category, title, "publishedAt", url, status, "skipReason")
            VALUES (${id}, 'cvm_ipe', ${id}, ${document.cnpj ?? CNPJ}, ${[...(document.assetIds ?? [HELD])]}::uuid[], ${document.category ?? 'relevant_fact'},
                ${document.title}, ${document.at}::timestamptz, 'https://www.rad.cvm.gov.br/x', ${document.status ?? 'summarized'}, ${document.skipReason ?? null})`.execute(
            db
        );
        if (document.summary !== undefined) {
            await sql`INSERT INTO "MarketDocumentSummaries" (id, "documentId", locale, "promptVersion", summary, kind, relevance, discard)
                VALUES (${IdUtil.newId()}, ${id}, ${document.summary.locale ?? 'pt-BR'}, 'v1', ${document.summary.text}, 'result', 2, ${document.summary.discard})`.execute(
                db
            );
        }
        return id;
    }

    function query(overrides: Partial<DocumentFeedRowQuery> = {}): DocumentFeedRowQuery {
        return { assetIds: [HELD, OTHER_HELD], before: null, search: null, limit: 3, locales: ['pt-BR'], ...overrides };
    }

    async function titlesOf(overrides: Partial<DocumentFeedRowQuery>): Promise<string[]> {
        const rows: MarketDocumentRow[] = await repository.findFeedPage(query(overrides));
        return rows.map((row: MarketDocumentRow): string => row.title);
    }

    async function everyPage(overrides: Partial<DocumentFeedRowQuery>, between?: () => Promise<void>): Promise<string[]> {
        const titles: string[] = [];
        let page: MarketDocumentRow[] = await repository.findFeedPage(query(overrides));
        while (page.length > 0) {
            titles.push(...page.map((row: MarketDocumentRow): string => row.title));
            const last: MarketDocumentRow | undefined = page.at(-1);
            await between?.();
            page =
                last === undefined
                    ? []
                    : await repository.findFeedPage(query({ ...overrides, before: { publishedAt: last.publishedAt, id: last.id } }));
        }
        return titles;
    }

    async function seedStock(): Promise<void> {
        await seed({ title: 'd1', at: '2026-11-20T15:00:00Z' });
        await seed({ title: 'd2 reenvio antigo', at: '2026-11-19T10:00:00Z' });
        await seed({ title: 'd2 reenvio novo', at: '2026-11-19T18:00:00Z' });
        await seed({ title: 'd2 outra categoria', at: '2026-11-19T12:00:00Z', category: 'market_notice' });
        await seed({ title: 'descartado', at: '2026-11-21T09:00:00Z', summary: { text: 'nada', discard: true } });
        await seed({ title: 'rotina', at: '2026-11-21T08:00:00Z', status: 'skipped', skipReason: 'routine_category' });
        await seed({ title: 'escaneado', at: '2026-11-18T08:00:00Z', status: 'skipped', skipReason: 'scanned' });
        await seed({ title: 'de quem não tem', at: '2026-11-21T07:00:00Z', assetIds: [NOT_HELD], cnpj: OTHER_CNPJ });
        await seed({ title: 'pendente', at: '2026-11-21T06:00:00Z', status: 'pending' });
        await seed({ title: 'fundo', at: '2026-11-17T08:00:00Z', assetIds: [OTHER_HELD], cnpj: OTHER_CNPJ });
        await seed({ title: 'antigo de 2024', at: '2024-06-01T08:00:00Z' });
    }

    it('pages newest first without repeating or skipping, even with a document arriving between pages', async () => {
        await inRollback(database.client, async () => {
            await seedStock();
            let arrived: boolean = false;
            const titles: string[] = await everyPage({}, async () => {
                if (!arrived) {
                    arrived = true;
                    await seed({ title: 'chegou depois', at: '2026-11-28T08:00:00Z' });
                }
            });

            expect(titles).toEqual(['d1', 'd2 reenvio novo', 'd2 outra categoria', 'escaneado', 'fundo', 'antigo de 2024']);
        });
    });

    it('keeps the page size when the newest document has a discarded summary', async () => {
        await inRollback(database.client, async () => {
            await seedStock();

            expect(await titlesOf({})).toEqual(['d1', 'd2 reenvio novo', 'd2 outra categoria']);
        });
    });

    it('shows a resend once, the newest, even when the pair is split by the page boundary', async () => {
        await inRollback(database.client, async () => {
            await seedStock();

            expect(await everyPage({ limit: 1 })).toEqual([
                'd1',
                'd2 reenvio novo',
                'd2 outra categoria',
                'escaneado',
                'fundo',
                'antigo de 2024'
            ]);
        });
    });

    it('a summary discarded in the account locale hides the document, and the default locale decides when there is none', async () => {
        await inRollback(database.client, async () => {
            await seed({ title: 'descartado em en', at: '2026-11-20T15:00:00Z', summary: { text: 'x', discard: true, locale: 'en' } });
            await seed({ title: 'descartado em pt', at: '2026-11-20T14:00:00Z', summary: { text: 'x', discard: true } });

            expect(await titlesOf({ locales: ['en', 'pt-BR'] })).toEqual([]);
            expect(await titlesOf({ locales: ['pt-BR'] })).toEqual(['descartado em en']);
        });
    });

    it('finds by title and summary ignoring case and accents, and by the assets the search names', async () => {
        await inRollback(database.client, async () => {
            await seed({ title: 'Comunicação ao Mercado', at: '2026-11-20T15:00:00Z' });
            await seed({ title: 'Resultado', at: '2026-11-19T14:00:00Z', summary: { text: 'Distribuição de DIVIDENDOS', discard: false } });
            await seed({ title: 'Informe do fundo', at: '2026-11-20T13:00:00Z', assetIds: [OTHER_HELD], cnpj: OTHER_CNPJ });

            const search = (text: string, assetIds: readonly string[] = []): Partial<DocumentFeedRowQuery> => ({
                search: { pattern: likePattern(text), assetIds }
            });
            expect(await titlesOf(search('comunicacao'))).toEqual(['Comunicação ao Mercado']);
            expect(await titlesOf(search('distribuicao de dividendos'))).toEqual(['Resultado']);
            expect(await titlesOf(search('hglg', [OTHER_HELD]))).toEqual(['Informe do fundo']);
        });
    });

    it('escapes % and _ in the search text', async () => {
        await inRollback(database.client, async () => {
            await seed({ title: 'Alta de 50% no lucro', at: '2026-11-20T15:00:00Z' });
            await seed({ title: 'Alta de 500 no lucro', at: '2026-11-19T14:00:00Z' });
            await seed({ title: 'Plano a_b', at: '2026-11-18T13:00:00Z' });
            await seed({ title: 'Plano axb', at: '2026-11-17T12:00:00Z' });

            expect(await titlesOf({ search: { pattern: likePattern('50%'), assetIds: [] } })).toEqual(['Alta de 50% no lucro']);
            expect(await titlesOf({ search: { pattern: likePattern('a_b'), assetIds: [] } })).toEqual(['Plano a_b']);
        });
    });
});
