import { DownloadGuide, guideViewOf } from '../guides/download-guide';
import { INVESTMENT_GUIDES } from '../guides/investment-guides';
import { withState } from '../script-turn';
import { ScriptCard, ScriptChip, ScriptTurn } from '../script.types';
import { PortfolioScriptState } from './portfolio.types';

export const NO_FILE_CHIP: ScriptChip = { id: 'files.none', label: 'Não tenho agora', quiet: true, action: { type: 'NO_FILE' } };

export function withPortfolio(turn: ScriptTurn, patch: Partial<PortfolioScriptState>): ScriptTurn {
    return withState(turn, { portfolio: { ...turn.state.portfolio, ...patch } });
}

export function withoutHolds(turn: ScriptTurn): ScriptTurn {
    return withPortfolio(turn, { review: null, consent: null });
}

export function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`;
}

export interface UploadSpec {
    readonly guide: string | null;
    readonly accept: string;
    readonly expect: string;
}

export function uploadCard(spec: UploadSpec): ScriptCard {
    const guide: DownloadGuide | undefined = spec.guide === null ? undefined : INVESTMENT_GUIDES.get(spec.guide);
    return { type: 'upload', guide: guideViewOf(guide), accept: spec.accept, expect: spec.expect };
}
