import { describe, expect, it, vi } from 'vitest';
import { makeCategory, makeRule } from '../../../../test/support/spending-factories';
import { CategoryNotFoundError } from '../domain/categories.errors';
import { CategoryRule } from '../domain/categories.types';
import { CategoryRuleDomain } from '../domain/category-rule.domain';
import { CategoryReaderService } from './category-reader.service';
import { CategoryRuleService } from './category-rule.service';
import { SpendingCategoriesLogService } from './spending-categories-log.service';
import { SpendingCategoriesMetricsService } from './spending-categories-metrics.service';

interface Built {
    readonly service: CategoryRuleService;
    readonly rules: Record<string, ReturnType<typeof vi.fn>>;
    readonly ruleWritten: ReturnType<typeof vi.fn>;
    readonly ruleAction: ReturnType<typeof vi.fn>;
}

function build(existing: CategoryRule | null): Built {
    const rules: Record<string, ReturnType<typeof vi.fn>> = {
        listActive: vi.fn().mockResolvedValue([]),
        findById: vi.fn().mockResolvedValue(existing),
        findByMatch: vi.fn().mockResolvedValue(existing),
        create: vi.fn().mockImplementation((input: object) => Promise.resolve(makeRule({ ...input }))),
        update: vi.fn().mockImplementation((_id: string, input: object) => Promise.resolve(makeRule({ ...existing, ...input }))),
        remove: vi.fn().mockResolvedValue(undefined)
    };
    const ruleWritten: ReturnType<typeof vi.fn> = vi.fn();
    const ruleAction: ReturnType<typeof vi.fn> = vi.fn();
    const reader: CategoryReaderService = {
        requireById: vi
            .fn()
            .mockImplementation((id: string) =>
                id === 'missing' ? Promise.reject(new CategoryNotFoundError(id)) : Promise.resolve(makeCategory({ id }))
            )
    } as unknown as CategoryReaderService;
    const service: CategoryRuleService = new CategoryRuleService(
        rules as unknown as CategoryRuleDomain,
        reader,
        { ruleWritten } as unknown as SpendingCategoriesLogService,
        { ruleAction } as unknown as SpendingCategoriesMetricsService
    );
    return { service, rules, ruleWritten, ruleAction };
}

describe('CategoryRuleService.upsertFromCorrection', () => {
    it('cria a regra quando não existe e normaliza o padrão de descrição', async () => {
        const built: Built = build(null);

        const rule: CategoryRule = await built.service.upsertFromCorrection({
            matchType: 'description',
            pattern: 'Padaria *Estrela 1234',
            label: 'Padaria Estrela',
            appliesTo: 'out',
            categoryId: 'c1'
        });

        expect(built.rules['findByMatch']).toHaveBeenCalledWith('description', 'PADARIA ESTRELA', 'out');
        expect(built.rules['create']).toHaveBeenCalledWith({
            categoryId: 'c1',
            matchType: 'description',
            pattern: 'PADARIA ESTRELA',
            label: 'Padaria Estrela',
            appliesTo: 'out',
            isSample: false
        });
        expect(rule.pattern).toBe('PADARIA ESTRELA');
        expect(built.ruleWritten).toHaveBeenCalledWith(rule.id, 'description', 'learned', 0);
        expect(built.ruleAction).toHaveBeenCalledWith('learned', 'description');
    });

    it('não mexe na chave do favorecido', async () => {
        const built: Built = build(null);

        await built.service.upsertFromCorrection({
            matchType: 'counterparty',
            pattern: 'AbC123-xyz',
            label: 'Maria Souza',
            appliesTo: 'out',
            categoryId: 'c1'
        });

        expect(built.rules['findByMatch']).toHaveBeenCalledWith('counterparty', 'AbC123-xyz', 'out');
    });

    it('troca a categoria da regra existente em vez de duplicar', async () => {
        const existing: CategoryRule = makeRule({ id: 'r1', matchType: 'contains', pattern: 'PADARIA', categoryId: 'old' });
        const built: Built = build(existing);

        const rule: CategoryRule = await built.service.upsertFromCorrection({
            matchType: 'contains',
            pattern: 'padaria',
            label: 'padaria',
            appliesTo: 'any',
            categoryId: 'new'
        });

        expect(built.rules['create']).not.toHaveBeenCalled();
        expect(built.rules['update']).toHaveBeenCalledWith('r1', { categoryId: 'new', label: 'padaria' }, existing);
        expect(rule.categoryId).toBe('new');
        expect(built.ruleAction).toHaveBeenCalledWith('updated', 'contains');
    });

    it('devolve a regra existente se a atualização não achar a linha', async () => {
        const existing: CategoryRule = makeRule({ id: 'r1', pattern: 'PADARIA' });
        const built: Built = build(existing);
        built.rules['update']?.mockResolvedValue(null);

        const rule: CategoryRule = await built.service.upsertFromCorrection({
            matchType: 'contains',
            pattern: 'PADARIA',
            label: 'x',
            appliesTo: 'any',
            categoryId: 'c1'
        });

        expect(rule).toBe(existing);
    });

    it('corta o label em 80 caracteres', async () => {
        const built: Built = build(null);

        await built.service.upsertFromCorrection({
            matchType: 'contains',
            pattern: 'PADARIA',
            label: 'x'.repeat(200),
            appliesTo: 'any',
            categoryId: 'c1'
        });

        expect((built.rules['create']?.mock.calls[0]?.[0] as { label: string }).label).toHaveLength(80);
    });

    it('recusa categoria inexistente sem gravar', async () => {
        const built: Built = build(null);

        await expect(
            built.service.upsertFromCorrection({
                matchType: 'contains',
                pattern: 'PADARIA',
                label: 'x',
                appliesTo: 'any',
                categoryId: 'missing'
            })
        ).rejects.toBeInstanceOf(CategoryNotFoundError);
        expect(built.rules['create']).not.toHaveBeenCalled();
    });
});

describe('CategoryRuleService.listForCompany', () => {
    it('lista as regras do domínio', async () => {
        const built: Built = build(null);

        await expect(built.service.listForCompany()).resolves.toEqual([]);
    });
});

describe('CategoryRuleService samples', () => {
    it('marca a regra criada a partir de uma transação de exemplo', async () => {
        const built: Built = build(null);

        const rule: CategoryRule = await built.service.upsertFromCorrection({
            matchType: 'description',
            pattern: 'PADARIA',
            label: 'Padaria',
            appliesTo: 'out',
            categoryId: 'c1',
            isSample: true
        });

        expect(rule.isSample).toBe(true);
        expect(built.rules['create']).toHaveBeenCalledWith(expect.objectContaining({ isSample: true }));
    });

    it('cria regra real por padrão e remove só as de exemplo', async () => {
        const built: Built = build(null);
        built.rules['removeSamples'] = vi.fn().mockResolvedValue(2);

        await built.service.upsertFromCorrection({
            matchType: 'description',
            pattern: 'PADARIA',
            label: 'Padaria',
            appliesTo: 'out',
            categoryId: 'c1'
        });

        expect(built.rules['create']).toHaveBeenCalledWith(expect.objectContaining({ isSample: false }));
        await expect(built.service.removeSamples()).resolves.toBe(2);
    });
});

describe('CategoryRuleService reversão de correção', () => {
    it('upsertFromCorrectionWithBefore devolve previous nulo quando cria e o estado anterior quando atualiza', async () => {
        const fresh: Built = build(null);
        const created = await fresh.service.upsertFromCorrectionWithBefore({
            matchType: 'description',
            pattern: 'Cine Bistrô',
            label: 'Cine Bistrô',
            appliesTo: 'out',
            categoryId: 'c1'
        });
        expect(created.previous).toBeNull();
        expect(created.rule.categoryId).toBe('c1');

        const existing: CategoryRule = makeRule({ id: 'r1', matchType: 'description', pattern: 'CINE BISTRO', categoryId: 'old' });
        const updating: Built = build(existing);
        const updated = await updating.service.upsertFromCorrectionWithBefore({
            matchType: 'description',
            pattern: 'Cine Bistrô',
            label: 'Cine Bistrô',
            appliesTo: 'out',
            categoryId: 'new'
        });
        expect(updated.previous).toBe(existing);
        expect(updated.rule.categoryId).toBe('new');
    });

    it('findById delega ao domínio', async () => {
        const existing: CategoryRule = makeRule({ id: 'r1' });
        const built: Built = build(existing);

        await expect(built.service.findById('r1')).resolves.toBe(existing);
    });

    it('restoreFromCorrection devolve a regra restaurada, ignora regra ausente e valida categoria', async () => {
        const missing: Built = build(null);
        await expect(missing.service.restoreFromCorrection('r1', { categoryId: 'c1', label: 'A', appliesTo: 'out' })).resolves.toBeNull();

        const existing: CategoryRule = makeRule({ id: 'r1', matchType: 'description', categoryId: 'new' });
        const built: Built = build(existing);
        const restored = await built.service.restoreFromCorrection('r1', { categoryId: 'old', label: 'x'.repeat(120), appliesTo: 'out' });

        expect(restored?.categoryId).toBe('old');
        expect(built.rules['update']).toHaveBeenCalledWith('r1', { categoryId: 'old', label: 'x'.repeat(80), appliesTo: 'out' }, existing);
        expect(built.ruleWritten).toHaveBeenCalledWith('r1', 'description', 'updated', 0);
        expect(built.ruleAction).toHaveBeenCalledWith('updated', 'description');

        built.rules['update']?.mockResolvedValueOnce(null);
        await expect(built.service.restoreFromCorrection('r1', { categoryId: 'old', label: 'A', appliesTo: 'out' })).resolves.toBeNull();

        await expect(
            built.service.restoreFromCorrection('r1', { categoryId: 'missing', label: 'A', appliesTo: 'out' })
        ).rejects.toBeInstanceOf(CategoryNotFoundError);
    });

    it('removeFromCorrection remove a regra existente e ignora quando já não existe', async () => {
        const missing: Built = build(null);
        await missing.service.removeFromCorrection('r1');
        expect(missing.rules['remove']).not.toHaveBeenCalled();

        const existing: CategoryRule = makeRule({ id: 'r1', matchType: 'description' });
        const built: Built = build(existing);
        await built.service.removeFromCorrection('r1');

        expect(built.rules['remove']).toHaveBeenCalledWith('r1');
        expect(built.ruleWritten).toHaveBeenCalledWith('r1', 'description', 'removed', 0);
        expect(built.ruleAction).toHaveBeenCalledWith('removed', 'description');
    });
});
