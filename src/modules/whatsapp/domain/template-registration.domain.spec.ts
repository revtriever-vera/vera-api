import { describe, expect, it, vi } from 'vitest';
import { TemplateRegistrationDomain } from './template-registration.domain';

function domainWith(row: Record<string, unknown> | null): TemplateRegistrationDomain {
    return new TemplateRegistrationDomain({ findApproved: vi.fn().mockResolvedValue(row) } as never);
}

describe('TemplateRegistrationDomain.isApproved', () => {
    it('aprovado de utilidade serve; sem categoria gravada (antes da primeira sincronização) também', async () => {
        expect(await domainWith({ category: 'UTILITY' }).isApproved('hosted', 'vera_aviso', 'pt_BR')).toBe(true);
        expect(await domainWith({ category: null }).isApproved('hosted', 'vera_lembrete_v2', 'pt_BR')).toBe(true);
    });

    it('aprovado em outra categoria (marketing) é indisponível; sem aprovação também', async () => {
        expect(await domainWith({ category: 'MARKETING' }).isApproved('hosted', 'vera_aviso', 'pt_BR')).toBe(false);
        expect(await domainWith(null).isApproved('hosted', 'vera_aviso', 'pt_BR')).toBe(false);
    });
});
