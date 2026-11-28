import { DownloadGuide, guideViewOf } from '../guides/download-guide';
import { INVESTMENT_GUIDES } from '../guides/investment-guides';
import { withState } from '../script-turn';
import { ScriptCard, ScriptTurn } from '../script.types';
import { PortfolioScriptState } from './portfolio.types';

export function withPortfolio(turn: ScriptTurn, patch: Partial<PortfolioScriptState>): ScriptTurn {
    return withState(turn, { portfolio: { ...turn.state.portfolio, ...patch } });
}

export function withoutHolds(turn: ScriptTurn): ScriptTurn {
    return withPortfolio(turn, { review: null, consent: null });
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
