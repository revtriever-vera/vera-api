import { describe, expect, it } from 'vitest';
import { FORBIDDEN_VOICE_TERMS } from '../../../../test/support/voice-of-vera';
import { APP_LOCALES, AppLocale } from '../../../shared/i18n/locale';
import { STUDY_CATALOG } from './study-catalog';
import {
    STUDY_FORMATS,
    STUDY_IMAGE_HOSTS,
    STUDY_MAX_SUMMARY_CHARS,
    STUDY_SOURCES,
    STUDY_THEMES,
    STUDY_TRIGGERS,
    StudyMaterial,
    StudyText
} from './study.types';

const ALLOWED_PREFIXES: readonly string[] = [
    'www.gov.br/investidor/',
    'www.bcb.gov.br/',
    'www.tesourodireto.com.br/',
    'borainvestir.b3.com.br/'
];
const MAX_TITLE_CHARS: number = 100;
const MIN_KEYWORDS: number = 3;
const ISO_DATE: RegExp = /^\d{4}-\d{2}-\d{2}$/;
const ID: RegExp = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const THEMES: ReadonlySet<string> = new Set(STUDY_THEMES);
const TRIGGERS: ReadonlySet<string> = new Set(STUDY_TRIGGERS);
const SOURCES: ReadonlySet<string> = new Set(STUDY_SOURCES);
const FORMATS: ReadonlySet<string> = new Set(STUDY_FORMATS);

const GOV_BR_PORTAL: string = 'www.gov.br/';

function urlProblems(material: StudyMaterial): string[] {
    if (!material.url.startsWith('https://')) {
        return [`${material.id}: url is not https`];
    }
    const rest: string = material.url.slice('https://'.length);
    const allowed: boolean = ALLOWED_PREFIXES.some((prefix: string): boolean => rest.startsWith(prefix));
    if (!allowed) {
        return [`${material.id}: domain not allowed`];
    }
    return rest.startsWith(GOV_BR_PORTAL) && rest.endsWith('.pdf') ? [`${material.id}: gov.br file page instead of the file`] : [];
}

function imageProblems(material: StudyMaterial): string[] {
    if (material.imageUrl === null) {
        return [];
    }
    const host: string | null = STUDY_IMAGE_HOSTS[material.source];
    const url: URL | null = URL.canParse(material.imageUrl) ? new URL(material.imageUrl) : null;
    if (url?.protocol !== 'https:') {
        return [`${material.id}: image is not https`];
    }
    return host !== null && (url.hostname === host || url.hostname.endsWith(`.${host}`))
        ? []
        : [`${material.id}: image host not of the source`];
}

function textProblems(material: StudyMaterial, locale: AppLocale): string[] {
    const text: StudyText = material.texts[locale];
    const problems: string[] = [];
    if (text.title.length === 0 || text.title.length > MAX_TITLE_CHARS) {
        problems.push(`${material.id} ${locale}: title length`);
    }
    if (text.summary.length === 0 || text.summary.length > STUDY_MAX_SUMMARY_CHARS) {
        problems.push(`${material.id} ${locale}: summary length`);
    }
    if (FORBIDDEN_VOICE_TERMS[locale].test(`${text.title} ${text.summary}`)) {
        problems.push(`${material.id} ${locale}: forbidden voice term`);
    }
    return problems;
}

function fieldProblems(material: StudyMaterial): string[] {
    const problems: string[] = [];
    if (!ID.test(material.id)) {
        problems.push(`${material.id}: malformed id`);
    }
    if (!THEMES.has(material.theme)) {
        problems.push(`${material.id}: unknown theme`);
    }
    if (material.triggers.some((trigger: string): boolean => !TRIGGERS.has(trigger))) {
        problems.push(`${material.id}: unknown trigger`);
    }
    if (!SOURCES.has(material.source) || !FORMATS.has(material.format)) {
        problems.push(`${material.id}: unknown source or format`);
    }
    if (!ISO_DATE.test(material.checkedAt)) {
        problems.push(`${material.id}: checkedAt is not YYYY-MM-DD`);
    }
    if (material.keywords.length < MIN_KEYWORDS || material.keywords.some((keyword: string): boolean => keyword.trim() === '')) {
        problems.push(`${material.id}: needs search keywords`);
    }
    return problems;
}

function catalogProblems(catalog: readonly StudyMaterial[]): string[] {
    const ids: string[] = catalog.map((material: StudyMaterial): string => material.id);
    const duplicated: string[] = ids.filter((id: string, index: number): boolean => ids.indexOf(id) !== index);
    const covered: ReadonlySet<string> = new Set(catalog.flatMap((material: StudyMaterial): readonly string[] => material.triggers));
    const orphanTriggers: string[] = STUDY_TRIGGERS.filter((trigger: string): boolean => !covered.has(trigger));
    return [
        ...duplicated.map((id: string): string => `${id}: duplicated id`),
        ...orphanTriggers.map((trigger: string): string => `${trigger}: trigger without material`),
        ...catalog.flatMap((material: StudyMaterial): string[] => [
            ...fieldProblems(material),
            ...urlProblems(material),
            ...imageProblems(material),
            ...APP_LOCALES.flatMap((locale: AppLocale): string[] => textProblems(material, locale))
        ])
    ];
}

function firstMaterial(): StudyMaterial {
    const material: StudyMaterial | undefined = STUDY_CATALOG[0];
    if (material === undefined) {
        throw new Error('STUDY_CATALOG is empty');
    }
    return material;
}

function withFirst(change: Record<string, unknown>): readonly StudyMaterial[] {
    const broken: StudyMaterial = { ...firstMaterial(), ...change };
    return [broken, ...STUDY_CATALOG.slice(1)];
}

function withPtSummary(summary: string): readonly StudyMaterial[] {
    const material: StudyMaterial = firstMaterial();
    return withFirst({ texts: { ...material.texts, 'pt-BR': { ...material.texts['pt-BR'], summary } } });
}

describe('STUDY_CATALOG', () => {
    it('tem os 38 materiais da lista inicial, sem nenhum problema de formato', () => {
        expect(STUDY_CATALOG).toHaveLength(38);
        expect(catalogProblems(STUDY_CATALOG)).toEqual([]);
    });

    it('tem material em todo tema e em todo gatilho', () => {
        const themes: ReadonlySet<string> = new Set(STUDY_CATALOG.map((material: StudyMaterial): string => material.theme));
        expect(STUDY_THEMES.filter((theme: string): boolean => !themes.has(theme))).toEqual([]);
    });

    it('marca como pdf só o que é PDF, e todo conteúdo da fonte é em pt-BR', () => {
        for (const material of STUDY_CATALOG) {
            expect(material.format === 'pdf', material.id).toBe(/\.pdf(\/@@display-file\/file)?$/.test(material.url));
            expect(material.contentLocale, material.id).toBe('pt-BR');
        }
    });

    it('falha quando o material fica sem palavras-chave de busca', () => {
        expect(catalogProblems(withFirst({ keywords: [] }))).toContain('cvm-organize: needs search keywords');
    });

    it('falha quando o id se repete', () => {
        expect(catalogProblems([...STUDY_CATALOG, firstMaterial()])).toContain(`${firstMaterial().id}: duplicated id`);
    });

    it('falha quando a URL não é https', () => {
        expect(catalogProblems(withFirst({ url: 'http://www.bcb.gov.br/cidadaniafinanceira' }))).toContain(
            `${firstMaterial().id}: url is not https`
        );
    });

    it('falha quando o domínio não está na lista permitida', () => {
        for (const url of ['https://www.example.com/fii', 'https://www.gov.br/receitafederal/x', 'https://b3.com.br/x']) {
            expect(catalogProblems(withFirst({ url })), url).toContain(`${firstMaterial().id}: domain not allowed`);
        }
    });

    it('só a B3 publica imagem que a Vera mostra, num subdomínio de b3.com.br', () => {
        const withImage: string[] = STUDY_CATALOG.filter((material: StudyMaterial): boolean => material.imageUrl !== null).map(
            (material: StudyMaterial): string => material.source
        );
        expect(new Set(withImage)).toEqual(new Set(['b3']));
        expect(withImage).toHaveLength(9);
    });

    it('falha quando a imagem não é https ou não é de um host da fonte', () => {
        const b3: StudyMaterial | undefined = STUDY_CATALOG.find((material: StudyMaterial): boolean => material.source === 'b3');
        const others: readonly StudyMaterial[] = STUDY_CATALOG.filter((material: StudyMaterial): boolean => material !== b3);
        const broken = (imageUrl: string, source: string = 'b3'): readonly StudyMaterial[] => [
            { ...(b3 as StudyMaterial), imageUrl, source: source as StudyMaterial['source'] },
            ...others
        ];
        const id: string = b3?.id ?? '';
        expect(catalogProblems(broken('http://cdn.borainvestir.b3.com.br/x.jpg'))).toContain(`${id}: image is not https`);
        expect(catalogProblems(broken('https://cdn.example.com/x.jpg'))).toContain(`${id}: image host not of the source`);
        expect(catalogProblems(broken('https://evilb3.com.br/x.jpg'))).toContain(`${id}: image host not of the source`);
        expect(catalogProblems(broken('https://cdn.borainvestir.b3.com.br/x.jpg', 'bcb'))).toContain(`${id}: image host not of the source`);
    });

    it('falha quando o resumo passa de 240 caracteres', () => {
        expect(catalogProblems(withPtSummary('a'.repeat(STUDY_MAX_SUMMARY_CHARS + 1)))).toContain(
            `${firstMaterial().id} pt-BR: summary length`
        );
    });

    it('falha quando o tema ou o gatilho não existe', () => {
        expect(catalogProblems(withFirst({ theme: 'astrologia' }))).toContain(`${firstMaterial().id}: unknown theme`);
        expect(catalogProblems(withFirst({ triggers: ['moon_phase'] }))).toContain(`${firstMaterial().id}: unknown trigger`);
    });

    it('falha quando um gatilho fica sem material', () => {
        const withoutGoals: readonly StudyMaterial[] = STUDY_CATALOG.map((material: StudyMaterial): StudyMaterial => ({
            ...material,
            triggers: material.triggers.filter((trigger: string): boolean => trigger !== 'goal_behind')
        }));
        expect(catalogProblems(withoutGoals)).toContain('goal_behind: trigger without material');
    });

    it('falha com termo proibido do tom de voz ou exclamação', () => {
        for (const summary of ['Descubra a sua jornada financeira.', 'Leia agora!', 'A IA explica.']) {
            expect(catalogProblems(withPtSummary(summary)), summary).toContain(`${firstMaterial().id} pt-BR: forbidden voice term`);
        }
    });
});
