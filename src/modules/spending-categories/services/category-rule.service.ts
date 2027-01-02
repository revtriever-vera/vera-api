import { Injectable } from '@nestjs/common';
import {
    CorrectionRuleInput,
    CategoryRule,
    RULE_ACTIONS,
    RULE_LABEL_MAX_LENGTH,
    RULE_MATCH_TYPES,
    RuleAction,
    RuleDirection,
    RuleMatchType
} from '../domain/categories.types';
import { CategoryRuleDomain } from '../domain/category-rule.domain';
import { toMatchType } from '../domain/category.mapper';
import { CategoryReaderService } from './category-reader.service';
import { normalizeDescription } from './description-normalizer.service';
import { SpendingCategoriesLogService } from './spending-categories-log.service';
import { SpendingCategoriesMetricsService } from './spending-categories-metrics.service';

export type { CategoryRule };

export interface UpsertedCorrectionRule {
    readonly rule: CategoryRule;
    readonly previous: CategoryRule | null;
}

export interface RestoreRuleInput {
    readonly categoryId: string;
    readonly label: string;
    readonly appliesTo: RuleDirection;
}

@Injectable()
export class CategoryRuleService {
    public constructor(
        private readonly rules: CategoryRuleDomain,
        private readonly reader: CategoryReaderService,
        private readonly logs: SpendingCategoriesLogService,
        private readonly metrics: SpendingCategoriesMetricsService
    ) {}

    public async listForCompany(): Promise<readonly CategoryRule[]> {
        return this.rules.listActive();
    }

    public async findById(id: string): Promise<CategoryRule | null> {
        return this.rules.findById(id);
    }

    public async upsertFromCorrection(input: CorrectionRuleInput): Promise<CategoryRule> {
        const result: UpsertedCorrectionRule = await this.upsertFromCorrectionWithBefore(input);
        return result.rule;
    }

    public async upsertFromCorrectionWithBefore(input: CorrectionRuleInput): Promise<UpsertedCorrectionRule> {
        await this.reader.requireById(input.categoryId);
        const pattern: string = input.matchType === RULE_MATCH_TYPES.counterparty ? input.pattern : normalizeDescription(input.pattern);
        const label: string = input.label.slice(0, RULE_LABEL_MAX_LENGTH);
        const existing: CategoryRule | null = await this.rules.findByMatch(input.matchType, pattern, input.appliesTo);
        const saved: CategoryRule =
            existing === null
                ? await this.rules.create({
                      categoryId: input.categoryId,
                      matchType: input.matchType,
                      pattern,
                      label,
                      appliesTo: input.appliesTo,
                      isSample: input.isSample ?? false
                  })
                : ((await this.rules.update(existing.id, { categoryId: input.categoryId, label }, existing)) ?? existing);
        this.record(saved, existing === null ? RULE_ACTIONS.learned : RULE_ACTIONS.updated);
        return { rule: saved, previous: existing };
    }

    public async restoreFromCorrection(id: string, previous: RestoreRuleInput): Promise<CategoryRule | null> {
        const current: CategoryRule | null = await this.rules.findById(id);
        if (current === null) {
            return null;
        }
        await this.reader.requireById(previous.categoryId);
        const label: string = previous.label.slice(0, RULE_LABEL_MAX_LENGTH);
        const restored: CategoryRule | null = await this.rules.update(
            id,
            { categoryId: previous.categoryId, label, appliesTo: previous.appliesTo },
            current
        );
        if (restored !== null) {
            this.record(restored, RULE_ACTIONS.updated);
        }
        return restored;
    }

    public async removeFromCorrection(id: string): Promise<void> {
        const current: CategoryRule | null = await this.rules.findById(id);
        if (current === null) {
            return;
        }
        await this.rules.remove(id);
        this.record(current, RULE_ACTIONS.removed);
    }

    public async removeSamples(): Promise<number> {
        return this.rules.removeSamples();
    }

    private record(rule: CategoryRule, action: RuleAction): void {
        const matchType: RuleMatchType = toMatchType(rule.matchType);
        this.logs.ruleWritten(rule.id, matchType, action, 0);
        this.metrics.ruleAction(action, matchType);
    }
}
