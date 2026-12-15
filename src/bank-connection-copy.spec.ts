import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { helpCatalogFor } from './modules/ai-assistant/domain/help/help-audio';
import { HELP_CATALOG } from './modules/ai-assistant/domain/help/help-catalog';
import { BANK_GUIDES, PLUGGY_GUIDE } from './modules/onboarding/domain/script/guides/bank-guides';
import type { GuideLink } from './modules/onboarding/domain/script/guides/download-guide';
import { EXPORT_LABELS } from './modules/transactions-export/domain/export-labels';

const PROVIDER: RegExp = /pluggy/i;
const ALLOWED: ReadonlyMap<string, string> = new Map([
    ['guide.pluggy.where', 'o serviço de Open Finance que a Vera usa (Pluggy)'],
    ['guide.pluggy.steps.1', '"MeuPluggy"'],
    ['guide.pluggy.links.0.url', 'https://meu.pluggy.ai'],
    ['guide.pluggy.links.1.url', 'https://dashboard.pluggy.ai'],
    ['guide.pluggy.links.2.url', 'https://dashboard.pluggy.ai/customization'],
    ['guide.pluggy.links.3.url', 'https://dashboard.pluggy.ai/applications'],
    ['help.settings-privacy.pt-BR.body', 'Pluggy'],
    ['help.settings-privacy.en.body', 'Pluggy']
]);

function violations(key: string, value: unknown): string[] {
    if (typeof value === 'string') {
        const allowed: string | undefined = ALLOWED.get(key);
        const text: string = allowed === undefined ? value : value.replace(allowed, '');
        return PROVIDER.test(text) ? [key] : [];
    }
    if (typeof value !== 'object' || value === null) {
        return [];
    }
    return Object.entries(value).flatMap(([field, child]: [string, unknown]): string[] => violations(`${key}.${field}`, child));
}

const SCRIPT: string = join(__dirname, 'modules/onboarding/domain/script');
const IDENTIFIER_FIELDS: ReadonlySet<string> = new Set(['type', 'id', 'path', 'connector', 'provider', 'key']);
const IDENTIFIER_LISTS: ReadonlySet<string> = new Set([
    'STEP_ACTION_TYPES',
    'SIMPLE_ACTION_TYPES',
    'SCRIPT_CARD_TYPES',
    'SPEND_PATHS',
    'SPENDING_STEPS',
    'DATA_ACTIONS'
]);

function scriptViolations(file: string): string[] {
    const source: ts.SourceFile = ts.createSourceFile(file, readFileSync(join(SCRIPT, file), 'utf8'), ts.ScriptTarget.Latest);
    const offenders: string[] = [];
    function visit(node: ts.Node): void {
        if (ts.isVariableDeclaration(node) && IDENTIFIER_LISTS.has(node.name.getText(source))) {
            return;
        }
        if (ts.isPropertyAssignment(node) && IDENTIFIER_FIELDS.has(node.name.getText(source))) {
            return;
        }
        if (ts.isTypeNode(node) || ts.isImportDeclaration(node)) {
            return;
        }
        if (
            ts.isBinaryExpression(node) &&
            (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
                node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)
        ) {
            return;
        }
        if ((ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node)) && PROVIDER.test(node.text)) {
            const line: number = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
            offenders.push(`${file}:${String(line)}`);
        }
        ts.forEachChild(node, visit);
    }
    visit(source);
    return offenders;
}

describe('nome do serviço de Open Finance', (): void => {
    it('fica fora das falas, rótulos e pendências do roteiro', (): void => {
        const files: string[] = readdirSync(SCRIPT, { recursive: true, encoding: 'utf8' }).filter(
            (file: string): boolean => file.endsWith('.ts') && !file.endsWith('.spec.ts') && file !== join('guides', 'bank-guides.ts')
        );
        expect(files).toContain('script-pending.ts');
        expect(files.flatMap(scriptViolations)).toEqual([]);
    });

    it('aparece no guia só na apresentação, no conector e nos endereços de configuração', (): void => {
        const offenders: string[] = [];
        for (const { key, ...guide } of [...BANK_GUIDES.values(), PLUGGY_GUIDE]) {
            offenders.push(...violations(`guide.${key}`, guide));
        }
        expect(offenders).toEqual([]);
        expect(PLUGGY_GUIDE.where).toContain(ALLOWED.get('guide.pluggy.where'));
        expect(PLUGGY_GUIDE.steps[1]).toContain(ALLOWED.get('guide.pluggy.steps.1'));
        expect(PLUGGY_GUIDE.links.map((link: GuideLink): string => link.url)).toEqual([
            ALLOWED.get('guide.pluggy.links.0.url'),
            ALLOWED.get('guide.pluggy.links.1.url'),
            ALLOWED.get('guide.pluggy.links.2.url'),
            ALLOWED.get('guide.pluggy.links.3.url')
        ]);
        expect(PLUGGY_GUIDE.steps[0]).toContain(PLUGGY_GUIDE.links[0]?.label);
        expect(PLUGGY_GUIDE.steps[1]).toContain(PLUGGY_GUIDE.links[1]?.label);
        expect(PLUGGY_GUIDE.steps[1]).toContain(PLUGGY_GUIDE.links[2]?.label);
        expect(PLUGGY_GUIDE.steps[1]).toContain(PLUGGY_GUIDE.links[3]?.label);
    });

    it('orienta em quatro etapas até o e-mail na janela da Vera sem Demo nem Item ID', (): void => {
        expect(PLUGGY_GUIDE.steps).toHaveLength(4);
        expect(PLUGGY_GUIDE.steps[3]).toMatch(/janela.*Vera.*e-mail/);
        expect(JSON.stringify(PLUGGY_GUIDE)).not.toMatch(/demo|item id/i);
    });

    it('fica fora dos textos de ajuda e de exportação, exceto na descrição de privacidade', (): void => {
        const offenders: string[] = violations('export', EXPORT_LABELS);
        for (const entry of [...HELP_CATALOG, ...helpCatalogFor(HELP_CATALOG, true)]) {
            const key: string = `help.${entry.id}`;
            offenders.push(...violations(key, entry.texts), ...violations(`${key}.screen`, entry.screen?.label));
        }
        expect([...new Set(offenders)]).toEqual([]);
    });
});
