import { StudyClassKey, StudyMaterialView, StudyTrigger } from './study.types';

export const CLASS_CONCENTRATION_MIN_BPS: number = 3000;
export const ISSUER_CONCENTRATION_MIN_BPS: number = 2000;
export const MATURITY_SOON_MAX_DAYS: number = 365;
export const SPENDING_ABOVE_AVERAGE_MIN_BPS: number = 1000;
export const STUDY_SUGGESTIONS_LIMIT: number = 3;

export const ISSUER_FACT_KINDS = {
    group: 'group',
    bucket: 'bucket'
} as const;

export type IssuerFactKind = (typeof ISSUER_FACT_KINDS)[keyof typeof ISSUER_FACT_KINDS];

export const CUT_FACT_STATUSES = ['cut_suggested', 'exceeds_flexible'] as const;

export const GOAL_BEHIND_STATUS = 'behind' as const;

export const DEVIATION_WITHIN = 'within' as const;

export interface ClassFact {
    readonly classId: string;
    readonly systemKey: string | null;
    readonly displayName: string;
    readonly shareBps: number;
    readonly targetBps: number;
}

export interface PortfolioFacts {
    readonly classes: readonly ClassFact[];
    readonly largestDeviation: { readonly classId: string; readonly status: string } | null;
}

export interface IssuerFact {
    readonly sovereign: boolean;
    readonly kind: IssuerFactKind;
    readonly name: string | null;
    readonly shareBps: number;
}

export interface FgcGroupFact {
    readonly groupName: string;
    readonly overMinor: number;
}

export interface MaturityFact {
    readonly name: string;
    readonly maturityDate: string;
    readonly daysToMaturity: number;
    readonly classKey: StudyClassKey | null;
}

export interface CategoryFact {
    readonly name: string;
    readonly spentMinor: number;
    readonly averageMinor: number | null;
    readonly deltaBps: number | null;
}

export interface SpendingFacts {
    readonly averageMonths: number;
    readonly categories: readonly CategoryFact[];
}

export interface CutsFacts {
    readonly status: string;
    readonly goalBps: number;
}

export interface GoalFact {
    readonly name: string;
    readonly status: string;
}

export interface StudyFacts {
    readonly portfolio: PortfolioFacts | null;
    readonly issuers: readonly IssuerFact[] | null;
    readonly fgcGroups: readonly FgcGroupFact[] | null;
    readonly maturities: readonly MaturityFact[] | null;
    readonly spending: SpendingFacts | null;
    readonly cuts: CutsFacts | null;
    readonly goals: readonly GoalFact[] | null;
}

export type FiredTrigger =
    | { readonly trigger: 'fgc_over_limit'; readonly groupName: string }
    | {
          readonly trigger: 'maturity_soon';
          readonly name: string;
          readonly maturityDate: string;
          readonly classKey: StudyClassKey | null;
      }
    | { readonly trigger: 'class_concentration'; readonly classKey: StudyClassKey; readonly shareBps: number }
    | { readonly trigger: 'issuer_concentration'; readonly groupName: string; readonly shareBps: number }
    | {
          readonly trigger: 'target_deviation';
          readonly className: string;
          readonly shareBps: number;
          readonly targetBps: number;
      }
    | {
          readonly trigger: 'spending_above_average';
          readonly categoryName: string;
          readonly deltaBps: number;
          readonly averageMonths: number;
      }
    | { readonly trigger: 'cut_suggested'; readonly goalBps: number }
    | { readonly trigger: 'goal_behind'; readonly goalName: string };

export interface StudySuggestion {
    readonly trigger: StudyTrigger;
    readonly classKey: StudyClassKey | null;
    readonly reason: string;
    readonly material: StudyMaterialView;
}
