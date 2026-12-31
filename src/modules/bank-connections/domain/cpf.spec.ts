import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { TaxpayerCpf } from './cpf';

describe('TaxpayerCpf', () => {
    it('aceita CPF válido com ou sem máscara e devolve só os 11 dígitos', () => {
        const masked: TaxpayerCpf = TaxpayerCpf.parse('529.982.247-25');
        const bare: TaxpayerCpf = TaxpayerCpf.parse(' 52998224725 ');

        expect(masked.digits()).toBe('52998224725');
        expect(bare.digits()).toBe('52998224725');
    });

    it('nunca expõe o CPF em JSON, string, Object.keys ou util.inspect', () => {
        const cpf: TaxpayerCpf = TaxpayerCpf.parse('529.982.247-25');

        expect(JSON.stringify(cpf)).toBe('"[redacted]"');
        expect(String(cpf)).toBe('[redacted]');
        expect(inspect(cpf)).toBe('[redacted]');
        expect(Object.keys(cpf)).toEqual([]);
    });

    it.each([
        '529.982.247-26',
        '529.982.247-15',
        '111.111.111-11',
        '00000000000',
        '5299822472',
        '529982247250',
        '529.982.247-25a',
        '529 982 247 25',
        ''
    ])('rejeita CPF inválido %s sem repetir o valor no erro', (raw: string) => {
        let caught: unknown = null;
        try {
            TaxpayerCpf.parse(raw);
        } catch (error: unknown) {
            caught = error;
        }

        expect(caught).toMatchObject({ code: 'connections.invalid_cpf', status: 400 });
        if (raw.length > 0) {
            expect(JSON.stringify(caught)).not.toContain(raw);
        }
    });
});
