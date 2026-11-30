import { describe, expect, it } from 'vitest';
import { decodeFeedCursor, encodeFeedCursor } from './learn-feed-cursor';
import { assembleFeedPage } from './learn-feed-page';
import { InvalidLearnFeedCursorError } from './learn-feed.errors';
import { FeedCursor, FeedEntry, FeedPage, LearnFeedFilter, SuggestedMaterial } from './learn-feed.types';

interface Dated {
    readonly id: string;
    readonly date: string;
}

interface Material {
    readonly id: string;
}

type Entry = FeedEntry<Dated, Material, string>;

function datedList(count: number): Dated[] {
    const start: number = Date.parse('2026-11-28T12:00:00.000Z');
    return Array.from({ length: count }, (_unused: unknown, index: number): Dated => ({
        id: `d${String(index).padStart(3, '0')}`,
        date: new Date(start - index * 3_600_000).toISOString()
    }));
}

function materialList(count: number): Material[] {
    return Array.from({ length: count }, (_unused: unknown, index: number): Material => ({ id: `m${String(index).padStart(2, '0')}` }));
}

function suggestionsOf(ids: readonly string[]): SuggestedMaterial<Material, string>[] {
    return ids.map((id: string): SuggestedMaterial<Material, string> => ({ material: { id }, suggestion: `porque ${id}` }));
}

function labels(entries: readonly Entry[]): string[] {
    return entries.map((entry: Entry): string =>
        entry.type === 'dated' ? entry.item.id : `${entry.item.id}${entry.suggestion === null ? '' : '*'}`
    );
}

function datedAfter(all: readonly Dated[], cursor: FeedCursor | null, limit: number): Dated[] {
    const last: FeedCursor['last'] = cursor?.last ?? null;
    if (cursor?.datedDone === true) {
        return [];
    }
    const after: Dated[] =
        last === null
            ? [...all]
            : all.filter((item: Dated): boolean => item.date < last.date || (item.date === last.date && item.id < last.id));
    return after.slice(0, limit + 1);
}

interface World {
    readonly dated: readonly Dated[];
    readonly materials: readonly Material[];
    readonly suggestions: readonly SuggestedMaterial<Material, string>[];
    readonly filter: LearnFeedFilter;
    readonly limit: number;
}

function page(world: World, cursor: FeedCursor | null): FeedPage<Dated, Material, string> {
    return assembleFeedPage<Dated, Material, string>({
        dated: datedAfter(world.dated, cursor, world.limit),
        materials: world.materials,
        suggestions: world.suggestions,
        filter: world.filter,
        cursor,
        limit: world.limit
    });
}

function everyPage(world: World): { pages: string[][]; lastCursor: FeedCursor | null } {
    const pages: string[][] = [];
    let current: FeedPage<Dated, Material, string> = page(world, null);
    pages.push(labels(current.entries));
    while (current.next !== null) {
        const cursor: FeedCursor = decodeFeedCursor(encodeFeedCursor(current.next));
        current = page(world, cursor);
        pages.push(labels(current.entries));
    }
    return { pages, lastCursor: current.next };
}

const WORLD: World = { dated: datedList(10), materials: materialList(5), suggestions: [], filter: 'all', limit: 7 };

describe('assembleFeedPage', () => {
    it('places one material after every 4 dated items', () => {
        expect(labels(page({ ...WORLD, limit: 12 }, null).entries)).toEqual([
            'd000',
            'd001',
            'd002',
            'd003',
            'm00',
            'd004',
            'd005',
            'd006',
            'd007',
            'm01',
            'd008',
            'd009'
        ]);
    });

    it('keeps the rhythm across pages', () => {
        expect(everyPage(WORLD).pages).toEqual([
            ['d000', 'd001', 'd002', 'd003', 'm00', 'd004', 'd005'],
            ['d006', 'd007', 'm01', 'd008', 'd009', 'm02', 'm03'],
            ['m04']
        ]);
    });

    it('puts the suggestions first, with their reason, and never shows them again', () => {
        const world: World = { ...WORLD, suggestions: suggestionsOf(['m03', 'm01']), limit: 8 };

        const { pages } = everyPage(world);

        expect(pages[0]).toEqual(['m03*', 'm01*', 'd000', 'd001', 'd002', 'd003', 'm00', 'd004']);
        expect(pages.flat().filter((label: string): boolean => label.startsWith('m01') || label.startsWith('m03'))).toEqual([
            'm03*',
            'm01*'
        ]);
    });

    it('lets the materials follow when the dated items run out in the middle of the page', () => {
        const entries: Entry[] = page({ ...WORLD, dated: datedList(2), limit: 6 }, null).entries;

        expect(labels(entries)).toEqual(['d000', 'd001', 'm00', 'm01', 'm02', 'm03']);
    });

    it('lets the dated items follow when the materials run out', () => {
        const { pages } = everyPage({ ...WORLD, materials: materialList(1), limit: 20 });

        expect(pages).toEqual([['d000', 'd001', 'd002', 'd003', 'm00', 'd004', 'd005', 'd006', 'd007', 'd008', 'd009']]);
    });

    it('with filter=study serves only suggestions and materials', () => {
        const { pages } = everyPage({ ...WORLD, suggestions: suggestionsOf(['m02']), filter: 'study', limit: 3 });

        expect(pages).toEqual([
            ['m02*', 'm00', 'm01'],
            ['m03', 'm04']
        ]);
    });

    it('with filter=assets serves only dated items, without suggestions', () => {
        const { pages } = everyPage({ ...WORLD, suggestions: suggestionsOf(['m02']), filter: 'assets', limit: 6 });

        expect(pages).toEqual([
            ['d000', 'd001', 'd002', 'd003', 'd004', 'd005'],
            ['d006', 'd007', 'd008', 'd009']
        ]);
    });

    it('an empty world is one empty page with no next cursor', () => {
        expect(page({ ...WORLD, dated: [], materials: [], filter: 'assets' }, null)).toEqual({ entries: [], next: null });
    });

    it('a dated list that fills the page exactly ends without an extra empty page', () => {
        const { pages, lastCursor } = everyPage({ ...WORLD, dated: datedList(6), materials: [], filter: 'assets', limit: 6 });

        expect(pages).toEqual([['d000', 'd001', 'd002', 'd003', 'd004', 'd005']]);
        expect(lastCursor).toBeNull();
    });

    it('pages 60 dated, 38 materials and 3 suggestions to the end, each item once', () => {
        const world: World = {
            dated: datedList(60),
            materials: materialList(38),
            suggestions: suggestionsOf(['m05', 'm17', 'm30']),
            filter: 'all',
            limit: 20
        };

        const { pages, lastCursor } = everyPage(world);
        const all: string[] = pages.flat().map((label: string): string => label.replace('*', ''));

        expect(all).toHaveLength(98);
        expect(new Set(all).size).toBe(98);
        expect(lastCursor).toBeNull();
        expect(pages[0]?.slice(0, 3)).toEqual(['m05*', 'm17*', 'm30*']);
    });
});

describe('feed cursor', () => {
    const cursor: FeedCursor = {
        version: 1,
        last: { date: '2026-11-28T12:00:00.000Z', id: '0199a000-0000-7000-8000-0000000000aa' },
        datedDone: false,
        datedOut: 8,
        materialsOut: 2,
        suggested: ['b3-fiis']
    };

    it('goes there and back as base64url', () => {
        const encoded: string = encodeFeedCursor(cursor);

        expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
        expect(decodeFeedCursor(encoded)).toEqual(cursor);
    });

    it('refuses what it did not issue', () => {
        const json = (value: unknown): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
        for (const raw of [
            'lixo',
            'not base64!',
            json({ ...cursor, version: 2 }),
            json({ ...cursor, datedOut: -1 }),
            json({ ...cursor, last: { date: 'ontem', id: 'x' } }),
            json({ ...cursor, extra: true }),
            'a'.repeat(3000)
        ]) {
            expect(() => decodeFeedCursor(raw), raw.slice(0, 20)).toThrow(InvalidLearnFeedCursorError);
        }
    });
});
