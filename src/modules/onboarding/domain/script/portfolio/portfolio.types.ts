import type { ConfirmedBalance } from '../../../../investment-import/services/position-intake.service';
import type { PendingItem } from '../script.types';

export const PORTFOLIO_STEPS = {
    sources: 'sources',
    b3File: 'b3File',
    b3Movement: 'b3Movement',
    extBroker: 'extBroker',
    extFile: 'extFile',
    cryptoExchange: 'cryptoExchange',
    cryptoFile: 'cryptoFile',
    cryptoPrint: 'cryptoPrint',
    bankFixed: 'bankFixed',
    target: 'target'
} as const;
export type PortfolioStep = (typeof PORTFOLIO_STEPS)[keyof typeof PORTFOLIO_STEPS];

export const PORTFOLIO_SOURCES = [
    { id: 'b3', label: 'Corretora no Brasil', hint: 'ações, FIIs, ETFs e Tesouro Direto, tudo pela B3', step: PORTFOLIO_STEPS.b3File },
    { id: 'ext', label: 'Corretora no exterior', hint: 'Avenue, Inter Global, Nomad e afins', step: PORTFOLIO_STEPS.extBroker },
    { id: 'crypto', label: 'Cripto', hint: 'Binance, Mercado Bitcoin, Coinbase', step: PORTFOLIO_STEPS.cryptoExchange },
    { id: 'bank', label: 'Renda fixa no banco', hint: 'CDB, LCI ou LCA direto no banco', step: PORTFOLIO_STEPS.bankFixed }
] as const;
export type PortfolioSource = (typeof PORTFOLIO_SOURCES)[number];
export type PortfolioSourceId = PortfolioSource['id'];
export const PORTFOLIO_SOURCE_IDS = ['b3', 'ext', 'crypto', 'bank'] as const satisfies readonly PortfolioSourceId[];

export const BROKERS = [
    { id: 'avenue', label: 'Avenue' },
    { id: 'inter', label: 'Inter' },
    { id: 'nomad', label: 'Nomad' },
    { id: 'xp', label: 'XP Internacional' },
    { id: 'btg', label: 'BTG Global' },
    { id: 'c6', label: 'C6 Global Invest' }
] as const;
export const BROKER_IDS = ['avenue', 'inter', 'nomad', 'xp', 'btg', 'c6', 'other'] as const;
export type BrokerId = (typeof BROKER_IDS)[number];

export const EXCHANGES = [
    { id: 'binance', label: 'Binance' },
    { id: 'coinbase', label: 'Coinbase' },
    { id: 'mb', label: 'Mercado Bitcoin' },
    { id: 'selfcustody', label: 'Carteira própria' }
] as const;
export const EXCHANGE_IDS = ['binance', 'coinbase', 'mb', 'selfcustody', 'other'] as const;
export type ExchangeId = (typeof EXCHANGE_IDS)[number];

export const TARGET_CHOICES = ['now', 'later'] as const;
export type TargetChoice = (typeof TARGET_CHOICES)[number];

export const MAX_ISSUER_CHARS = 80;

export const EVOLUTION_PREVIEW_HREF = '/portfolio/evolution' as const;

export const REVIEW_ORIGINS = { b3: 'b3', note: 'note', foreign: 'foreign', crypto: 'crypto', cryptoPrint: 'cryptoPrint' } as const;
export type ReviewOrigin = (typeof REVIEW_ORIGINS)[keyof typeof REVIEW_ORIGINS];
export type ConsentOrigin = Exclude<ReviewOrigin, 'b3' | 'crypto'>;

export interface PortfolioReview {
    readonly previewId: string;
    readonly origin: ReviewOrigin;
    readonly operations: number;
    readonly assets: number;
    readonly negotiation: boolean;
    readonly movement: boolean;
}

export interface PortfolioConsent {
    readonly sha256: string;
    readonly step: string;
    readonly origin: ConsentOrigin;
}

export interface PortfolioScriptState {
    readonly broker: BrokerId | null;
    readonly exchange: ExchangeId | null;
    readonly negotiation: boolean;
    readonly movement: boolean;
    readonly review: PortfolioReview | null;
    readonly consent: PortfolioConsent | null;
    readonly evolutionPreviewed: boolean;
    readonly targetNow: boolean;
}

export const INITIAL_PORTFOLIO_STATE: PortfolioScriptState = {
    broker: null,
    exchange: null,
    negotiation: false,
    movement: false,
    review: null,
    consent: null,
    evolutionPreviewed: false,
    targetNow: false
};

export type PortfolioAction =
    | { readonly type: 'CONFIRM_POSITIONS'; readonly positions: readonly ConfirmedBalance[] }
    | { readonly type: 'PICK_SOURCES'; readonly sources: readonly PortfolioSourceId[] }
    | { readonly type: 'PICK_BROKER'; readonly broker: BrokerId }
    | { readonly type: 'PICK_EXCHANGE'; readonly exchange: ExchangeId }
    | { readonly type: 'CONFIRM_IMPORT'; readonly stale?: boolean }
    | { readonly type: 'BANK_FIXED'; readonly issuer: string }
    | { readonly type: 'TARGET'; readonly choice: TargetChoice };

export type PortfolioEffect =
    | { readonly type: 'declaredPositions'; readonly positions: readonly ConfirmedBalance[] }
    | { readonly type: 'portfolioImport'; readonly previewId: string }
    | { readonly type: 'evolutionPreview'; readonly at: number };

export const PORTFOLIO_PENDING = {
    positionDetails: {
        key: 'portfolio.positionDetails',
        label: 'Investimentos: completar taxa, índice e vencimento da renda fixa ou quantidade dos ativos'
    },
    manual: { key: 'portfolio.manual', label: 'Investimentos: cadastrar os ativos à mão' },
    b3Negotiation: { key: 'portfolio.b3Negotiation', label: 'Investimentos: mandar a Negociação da B3' },
    b3Movement: { key: 'portfolio.b3Movement', label: 'Investimentos: mandar a Movimentação da B3' },
    b3Reports: {
        key: 'portfolio.b3Reports',
        label: 'Investimentos: mandar a Negociação e a Movimentação da B3 para a carteira completa'
    },
    foreignFile: { key: 'portfolio.foreignFile', label: 'Investimentos: mandar o extrato do exterior' },
    foreignManual: { key: 'portfolio.foreignManual', label: 'Investimentos: cadastrar o exterior à mão' },
    c6: { key: 'portfolio.c6', label: 'Investimentos: cadastrar o C6 Global Invest à mão' },
    cryptoFile: { key: 'portfolio.cryptoFile', label: 'Investimentos: mandar o CSV da exchange' },
    cryptoPrint: { key: 'portfolio.cryptoPrint', label: 'Investimentos: mandar o print da carteira de cripto' },
    cryptoManual: { key: 'portfolio.cryptoManual', label: 'Investimentos: cadastrar as criptos à mão' },
    noteManual: { key: 'portfolio.noteManual', label: 'Investimentos: cadastrar a nota à mão' },
    target: { key: 'portfolio.target', label: 'Investimentos: definir a carteira-alvo' }
} as const satisfies Record<string, PendingItem>;
