import { AppLocale } from '../../../shared/i18n/locale';

export const STUDY_SOURCES = ['cvm', 'bcb', 'tesouro_direto', 'b3'] as const;

export type StudySource = (typeof STUDY_SOURCES)[number];

export const STUDY_FORMATS = ['page', 'pdf'] as const;

export type StudyFormat = (typeof STUDY_FORMATS)[number];

export const STUDY_THEMES = [
    'comecar',
    'renda_fixa',
    'tesouro',
    'vencimento',
    'fgc',
    'fiis',
    'acoes',
    'cripto',
    'fundos',
    'diversificacao',
    'carteira_alvo',
    'orcamento',
    'dividas',
    'reserva',
    'objetivos',
    'impostos',
    'golpes'
] as const;

export type StudyTheme = (typeof STUDY_THEMES)[number];

export const STUDY_TRIGGERS = [
    'fgc_over_limit',
    'maturity_soon',
    'class_concentration',
    'issuer_concentration',
    'target_deviation',
    'spending_above_average',
    'cut_suggested',
    'goal_behind'
] as const;

export type StudyTrigger = (typeof STUDY_TRIGGERS)[number];

export const STUDY_CLASS_KEYS = ['rf_pos', 'rf_pre', 'rf_ipca', 'acoes_br', 'fii', 'acoes_eua', 'reits', 'cripto'] as const;

export type StudyClassKey = (typeof STUDY_CLASS_KEYS)[number];

export type StudyArea = 'portfolio' | 'spending' | 'both';

export interface StudyModules {
    readonly portfolio: boolean;
    readonly spending: boolean;
}

export const STUDY_THEME_AREAS: Readonly<Record<StudyTheme, StudyArea>> = {
    comecar: 'portfolio',
    renda_fixa: 'portfolio',
    tesouro: 'portfolio',
    vencimento: 'portfolio',
    fgc: 'portfolio',
    fiis: 'portfolio',
    acoes: 'portfolio',
    cripto: 'portfolio',
    fundos: 'portfolio',
    diversificacao: 'portfolio',
    carteira_alvo: 'portfolio',
    orcamento: 'spending',
    dividas: 'spending',
    reserva: 'both',
    objetivos: 'both',
    impostos: 'portfolio',
    golpes: 'portfolio'
};

export type StudyContentLocale = 'pt-BR';

export const STUDY_CONTENT_LOCALE: StudyContentLocale = 'pt-BR';

export const STUDY_MAX_SUMMARY_CHARS: number = 240;

export interface StudyText {
    readonly title: string;
    readonly summary: string;
}

export const STUDY_IMAGE_HOSTS: Readonly<Record<StudySource, string | null>> = {
    cvm: null,
    bcb: null,
    tesouro_direto: null,
    b3: 'b3.com.br'
};

export interface StudyMaterial {
    readonly id: string;
    readonly source: StudySource;
    readonly url: string;
    readonly imageUrl: string | null;
    readonly format: StudyFormat;
    readonly contentLocale: StudyContentLocale;
    readonly theme: StudyTheme;
    readonly triggers: readonly StudyTrigger[];
    readonly classKeys: readonly StudyClassKey[];
    readonly checkedAt: string;
    readonly texts: Readonly<Record<AppLocale, StudyText>>;
    readonly keywords: readonly string[];
    readonly synonyms: readonly string[];
}

export interface StudyMaterialSpec {
    readonly id: string;
    readonly source: StudySource;
    readonly url: string;
    readonly imageUrl?: string;
    readonly format?: StudyFormat;
    readonly theme: StudyTheme;
    readonly triggers?: readonly StudyTrigger[];
    readonly classKeys?: readonly StudyClassKey[];
    readonly checkedAt: string;
    readonly keywords: readonly string[];
    readonly synonyms?: readonly string[];
    readonly pt: StudyText;
    readonly en: StudyText;
}

export interface StudyMaterialView {
    readonly id: string;
    readonly source: StudySource;
    readonly url: string;
    readonly imageUrl: string | null;
    readonly format: StudyFormat;
    readonly contentLocale: StudyContentLocale;
    readonly theme: StudyTheme;
    readonly triggers: readonly StudyTrigger[];
    readonly classKeys: readonly StudyClassKey[];
    readonly checkedAt: string;
    readonly title: string;
    readonly summary: string;
}
