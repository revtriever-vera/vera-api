import { describe, expect, it } from 'vitest';
import { categoryDisplayName } from './system-category-names';

describe('categoryDisplayName', () => {
    it('usa o nome dado pela pessoa quando existe', () => {
        expect(categoryDisplayName('groceries', 'Feira', 'en')).toBe('Feira');
    });

    it('traduz a categoria padrão pelo idioma', () => {
        expect(categoryDisplayName('groceries', null, 'pt-BR')).toBe('Mercado');
        expect(categoryDisplayName('groceries', null, 'en')).toBe('Groceries');
    });

    it('sem nome e sem chave conhecida, devolve null', () => {
        expect(categoryDisplayName('nao_existe', null, 'pt-BR')).toBeNull();
        expect(categoryDisplayName(null, null, 'pt-BR')).toBeNull();
    });
});
