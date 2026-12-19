import { describe, expect, it, vi } from 'vitest';
import { LoginCodesRepository } from '../repositories/login-codes.repository';
import { LoginCode } from './identity.types';
import { LoginCodeDomain } from './login-code.domain';

const NOW: Date = new Date('2026-12-19T12:00:00.000Z');

function stored(overrides: Partial<LoginCode> = {}): LoginCode {
    return {
        id: 'code-1',
        emailHash: 'aa',
        codeHash: 'bb',
        attempts: 0,
        issuedAt: NOW,
        expiresAt: new Date('2026-12-19T12:10:00.000Z'),
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides
    };
}

function domainWith(
    row: LoginCode | null,
    consumed: boolean = true,
    attemptsAfter: number = 1
): {
    domain: LoginCodeDomain;
    consume: ReturnType<typeof vi.fn>;
    countFailure: ReturnType<typeof vi.fn>;
} {
    const consume: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(consumed);
    const countFailure: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(attemptsAfter);
    const repository: LoginCodesRepository = {
        lockByEmailHash: vi.fn().mockResolvedValue(row),
        consume,
        countFailure
    } as unknown as LoginCodesRepository;
    return { domain: new LoginCodeDomain(repository), consume, countFailure };
}

describe('LoginCodeDomain.check', () => {
    it('sem código, vencido ou esgotado responde spent sem contar tentativa', async () => {
        for (const row of [null, stored({ expiresAt: NOW }), stored({ attempts: 5 })]) {
            const { domain, consume, countFailure } = domainWith(row);

            expect(await domain.check('aa', 'bb', NOW)).toEqual({ check: 'spent', consumed: null });
            expect(consume).not.toHaveBeenCalled();
            expect(countFailure).not.toHaveBeenCalled();
        }
    });

    it('o código certo é consumido e aceito, devolvendo a linha consumida; se outra requisição consumiu antes, responde spent', async () => {
        const accepted = domainWith(stored());
        const raced = domainWith(stored(), false);

        expect(await accepted.domain.check('aa', 'bb', NOW)).toEqual({ check: 'accepted', consumed: stored() });
        expect(accepted.consume).toHaveBeenCalledWith(expect.objectContaining({ id: 'code-1' }));
        expect(await raced.domain.check('aa', 'bb', NOW)).toEqual({ check: 'spent', consumed: null });
    });

    it('o código errado conta a tentativa: invalid até a 4ª, spent na 5ª', async () => {
        const fourth = domainWith(stored({ attempts: 3 }), true, 4);
        const fifth = domainWith(stored({ attempts: 4 }), true, 5);

        expect(await fourth.domain.check('aa', 'cc', NOW)).toEqual({ check: 'invalid', consumed: null });
        expect(await fifth.domain.check('aa', 'cc', NOW)).toEqual({ check: 'spent', consumed: null });
        expect(fifth.countFailure).toHaveBeenCalledWith(expect.objectContaining({ attempts: 4 }), NOW);
        expect(fifth.consume).not.toHaveBeenCalled();
    });
});
