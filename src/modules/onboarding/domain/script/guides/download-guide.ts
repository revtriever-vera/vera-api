export const GUIDES_REVIEWED_ON: string = '2026-11-28';

export interface GuideLink {
    readonly label: string;
    readonly url: string;
}

export interface DownloadGuide {
    readonly key: string;
    readonly title: string;
    readonly where: string;
    readonly steps: readonly string[];
    readonly links: readonly GuideLink[];
    readonly notes: readonly string[];
    readonly checked: boolean;
}

export interface GuideView extends DownloadGuide {
    readonly reviewedOn: string;
}

export function guideViewOf(guide: DownloadGuide | undefined): GuideView | null {
    if (guide === undefined) {
        return null;
    }
    return { ...guide, reviewedOn: GUIDES_REVIEWED_ON };
}
