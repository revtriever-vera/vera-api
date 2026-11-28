import type { InvestmentFileReading } from '../../../../investment-import/services/investment-file-intake.service';
import { say } from '../script-turn';
import { ScriptChip, ScriptTurn } from '../script.types';
import { plural, withPortfolio } from './portfolio-turn';
import { PortfolioReview, REVIEW_ORIGINS, ReviewOrigin } from './portfolio.types';

const REVIEW_CHIPS: readonly ScriptChip[] = [
    { id: 'review.confirm', label: 'Adicionar à carteira', action: { type: 'CONFIRM_IMPORT' } },
    { id: 'review.fix', label: 'Tem algo errado', quiet: true, action: { type: 'FIX_IMPORT' } }
];

export interface ReviewSource {
    readonly origin: ReviewOrigin;
    readonly b3Reports: readonly string[];
}

function missesCost(reading: InvestmentFileReading, origin: ReviewOrigin): boolean {
    return origin === REVIEW_ORIGINS.cryptoPrint || reading.assumedCost > 0;
}

function remarksOf(reading: InvestmentFileReading, origin: ReviewOrigin): string[] {
    const remarks: string[] = [];
    if (missesCost(reading, origin)) {
        remarks.push('O print não traz o preço de compra: eu registro a quantidade, e você informa o preço médio depois, na carteira.');
    }
    if (reading.blocked > 0) {
        remarks.push(
            `${plural(reading.blocked, 'linha fica', 'linhas ficam')} de fora porque não consegui casar com um ativo que eu conheço. Você cadastra à mão depois, na carteira.`
        );
    }
    if (reading.addsToPosition > 0) {
        remarks.push(
            `${plural(reading.addsToPosition, 'linha mexe', 'linhas mexem')} em ativos que já estão na carteira; eu somo à posição.`
        );
    }
    return remarks;
}

function reviewOf(reading: InvestmentFileReading, source: ReviewSource): PortfolioReview {
    const b3: boolean = source.origin === REVIEW_ORIGINS.b3;
    return {
        previewId: reading.previewId,
        origin: source.origin,
        operations: reading.operations - reading.blocked - reading.duplicates,
        assets: reading.assets,
        negotiation: b3 && source.b3Reports.includes('negotiation'),
        movement: b3 && source.b3Reports.includes('movement')
    };
}

export function showReview(turn: ScriptTurn, reading: InvestmentFileReading, source: ReviewSource): ScriptTurn {
    const review: PortfolioReview = reviewOf(reading, source);
    const intro: string = `Foi isso que eu vi no arquivo: ${plural(review.operations, 'operação', 'operações')} em ${plural(review.assets, 'ativo', 'ativos')}. Confere antes de eu salvar na carteira:`;
    return say(withPortfolio(turn, { review, consent: null }), [intro, ...remarksOf(reading, source.origin)], {
        card: {
            type: 'review',
            previewId: reading.previewId,
            expiresAt: reading.expiresAt,
            source: reading.source,
            documentType: reading.documentType,
            operations: review.operations,
            assets: reading.assets,
            blocked: reading.blocked,
            duplicates: reading.duplicates,
            addsToPosition: reading.addsToPosition,
            missingCost: missesCost(reading, source.origin),
            positions: reading.positions
        },
        chips: REVIEW_CHIPS
    });
}
