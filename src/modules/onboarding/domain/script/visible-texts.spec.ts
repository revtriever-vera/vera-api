import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANK_GUIDES } from './guides/bank-guides';
import { DownloadGuide } from './guides/download-guide';
import { INVESTMENT_GUIDES } from './guides/investment-guides';
import { ONBOARDING_SCRIPT } from './onboarding-steps';
import { PORTFOLIO_PENDING, PORTFOLIO_STEPS } from './portfolio/portfolio.types';
import { stepPendingLabelOf } from './script-pending';
import { ScriptAction, ScriptMessage, ScriptState, ScriptTurn, WELCOME_STEPS } from './script.types';
import { LEGACY_SPENDING_STEPS, SPENDING_PENDING, SPENDING_STEPS } from './spending/spending.types';

const FORBIDDEN_PROVIDERS: RegExp = /pluggy|malvo/i;
const SRC_ROOT: string = join(__dirname, '../../../..');

const VISIBLE_TEXT_TARGETS: readonly string[] = [
    'modules/ai-assistant/domain/help',
    'core/mail/templates',
    'modules/billing/templates',
    'modules/goal-notices/domain',
    'modules/goal-notices/services/goal-behind.templates.ts',
    'modules/identity/templates',
    'modules/notices/domain',
    'modules/notices/templates',
    'modules/onboarding/domain/script/guides',
    'modules/plans/templates',
    'modules/portfolio-watch/domain/watch-center-notices.ts',
    'modules/portfolio-watch/services/portfolio-monthly-review.templates.ts',
    'modules/portfolio-watch/services/portfolio-watch-digest.templates.ts',
    'modules/portfolio-watch/services/portfolio-weekly-changes.templates.ts',
    'modules/recurring-notices/domain',
    'modules/recurring-notices/templates',
    'modules/whatsapp/domain/template-catalog.ts'
];

function collectFiles(target: string): string[] {
    if (!statSync(target).isDirectory()) {
        return [target];
    }
    return readdirSync(target, { withFileTypes: true }).flatMap((entry): string[] => {
        const path: string = join(target, entry.name);
        if (entry.isDirectory()) {
            return collectFiles(path);
        }
        return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
    });
}

function guideTexts(guide: DownloadGuide): string[] {
    return [guide.title, guide.where, ...guide.steps, ...guide.notes, ...guide.links.flatMap((link): string[] => [link.label, link.url])];
}

function visibleFromMessages(messages: readonly ScriptMessage[]): string[] {
    return messages.flatMap((message: ScriptMessage): string[] => [
        message.text,
        ...(message.payload.chips ?? []).map((chip): string => chip.label)
    ]);
}

function runSequence(start: ScriptState, actions: readonly ScriptAction[]): ScriptMessage[] {
    let state: ScriptState = start;
    const collected: ScriptMessage[] = [];
    for (const action of actions) {
        const turn: ScriptTurn = ONBOARDING_SCRIPT.reduce(state, action);
        state = turn.state;
        collected.push(...turn.messages);
    }
    return collected;
}

describe('textos visíveis sem Pluggy nem Malvo', () => {
    it('textos visíveis de ajuda, e-mails, avisos e guias não citam Pluggy nem Malvo (pt-BR e en)', () => {
        const files: string[] = VISIBLE_TEXT_TARGETS.flatMap((relative: string): string[] => collectFiles(join(SRC_ROOT, relative)));
        const offenders: string[] = files.filter((file: string): boolean => FORBIDDEN_PROVIDERS.test(readFileSync(file, 'utf8')));

        expect(files.length).toBeGreaterThan(20);
        expect(offenders).toEqual([]);
    });

    it('mensagens, botões, guias e pendências do onboarding não citam Pluggy nem Malvo', () => {
        const opened: ScriptTurn = ONBOARDING_SCRIPT.initial('Marina');
        const spendingStart: ScriptTurn = ONBOARDING_SCRIPT.reduce(opened.state, {
            type: 'CHOOSE_MODULES',
            portfolio: false,
            spending: true
        });
        const messages: ScriptMessage[] = [
            ...opened.messages,
            ...runSequence(opened.state, [{ type: 'EXPLAIN' }]),
            ...spendingStart.messages,
            ...runSequence(spendingStart.state, [
                { type: 'SPEND_PATH', path: 'bank' },
                { type: 'BANK_CONNECTED', connections: 0 },
                { type: 'BANK_CONNECTED', connections: 2 },
                { type: 'GOAL', goalBps: 2000 }
            ]),
            ...runSequence(spendingStart.state, [
                { type: 'SPEND_PATH', path: 'later' },
                { type: 'GOAL', goalBps: null }
            ]),
            ...runSequence({ ...spendingStart.state, step: LEGACY_SPENDING_STEPS.pluggySecret, plan: [] }, [
                { type: 'CREDENTIALS_SAVED', connections: 0 },
                { type: 'BANK_CONNECTED', connections: 1 }
            ]),
            ...runSequence({ ...spendingStart.state, step: LEGACY_SPENDING_STEPS.pluggyWidget, plan: [] }, [
                { type: 'PLUGGY_CONNECTED', connections: 1 }
            ]),
            ...runSequence({ ...spendingStart.state, step: LEGACY_SPENDING_STEPS.pluggyRange, plan: [] }, [{ type: 'PLUGGY_RANGE' }])
        ];
        const allSteps: string[] = [
            ...Object.values(WELCOME_STEPS),
            ...Object.values(PORTFOLIO_STEPS),
            ...Object.values(SPENDING_STEPS),
            ...Object.values(LEGACY_SPENDING_STEPS)
        ];
        const pendingLabels: string[] = [
            ...allSteps.map((step: string): string => stepPendingLabelOf(step) ?? ''),
            ...Object.values(SPENDING_PENDING).map((item): string => item.label),
            ...Object.values(PORTFOLIO_PENDING).map((item): string => item.label)
        ];
        const allGuides: string[] = [...BANK_GUIDES.values(), ...INVESTMENT_GUIDES.values()].flatMap((guide: DownloadGuide): string[] =>
            guideTexts(guide)
        );
        const visible: string[] = [...visibleFromMessages(messages), ...pendingLabels, ...allGuides];
        const offenders: string[] = visible.filter((text: string): boolean => FORBIDDEN_PROVIDERS.test(text));

        expect(visible.length).toBeGreaterThan(30);
        expect(offenders).toEqual([]);
    });
});
