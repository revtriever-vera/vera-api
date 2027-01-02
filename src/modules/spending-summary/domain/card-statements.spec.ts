import { describe, expect, it } from 'vitest';
import { card, COMPLETE, december, NOVEMBER, payment, row, salary } from '../../../../test/support/surplus-transaction';
import { calculateSurplus } from './monthly-surplus';

describe('card statement reconciliation', () => {
    it('replaces a 2500 payment on December 10 with purchases of 1800 in November and 700 in December', () => {
        const bank = [salary(), payment()];
        const both = [...bank, card('nov', '2026-11-15', -180_000), card('dec', '2026-12-03', -70_000)];
        expect(calculateSurplus(NOVEMBER, bank, COMPLETE).expensesMinor).toBe(0);
        expect(december(...bank)).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000,
            undetailedCardMinor: 250_000,
            reasons: ['missing_card_statement']
        });
        expect(calculateSurplus(NOVEMBER, both, COMPLETE).expensesMinor).toBe(180_000);
        expect(december(...both)).toMatchObject({ status: 'certain', expensesMinor: 70_000, savedMinor: 430_000, undetailedCardMinor: 0 });
    });

    it('uses one bill only once and adds separate partial payments even across months', () => {
        const rows = [
            salary(),
            card('shop', '2026-11-20', -250_000),
            payment(100_000, '2026-11-30', 'part1'),
            payment(150_000, '2026-12-03', 'part2')
        ];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({ expensesMinor: 250_000, undetailedCardMinor: 0, reasons: [] });
        expect(december(...rows)).toMatchObject({ status: 'certain', expensesMinor: 0, savedMinor: 500_000 });
        expect(december(...rows, payment())).toMatchObject({
            status: 'partial',
            undetailedCardMinor: 250_000,
            expensesMinor: 250_000,
            savedMinor: 250_000
        });
    });

    it('abate primeiro o mínimo e carrega o saldo para o ciclo seguinte', () => {
        const rows = [
            salary(),
            card('shop', '2026-10-28', -200_000),
            payment(30_000, '2026-11-10', 'minimum'),
            card('second', '2026-11-15', -100_000),
            card('interest', '2026-12-01', -20_000),
            payment(290_000)
        ];
        expect(calculateSurplus(NOVEMBER, rows, COMPLETE)).toMatchObject({ expensesMinor: 100_000, undetailedCardMinor: 0 });
        expect(december(...rows)).toMatchObject({ expensesMinor: 20_000, savedMinor: 480_000, undetailedCardMinor: 0 });
    });

    it('confirma o mínimo pago dois dias após o fechamento quando o saldo seguinte fecha, sem crédito na fatura', () => {
        const rows = [
            salary(),
            card('closed', '2026-12-03', -100_000),
            card('open', '2026-12-04', -5_000),
            payment(15_000, '2026-12-05', 'minimum'),
            card('next', '2027-01-03', -10_000),
            card('future', '2027-01-04', -20_000),
            payment(100_000, '2027-01-10', 'balance')
        ];
        expect(december(...rows)).toMatchObject({ expensesMinor: 105_000, undetailedCardMinor: 0, status: 'certain' });
        expect(calculateSurplus('2027-01', rows, COMPLETE)).toMatchObject({ expensesMinor: 30_000, undetailedCardMinor: 0 });
    });

    it('abate todas as compras conhecidas mesmo quando falta a fatura anterior', () => {
        const rows = [
            salary(),
            payment(100_000, '2026-11-10', 'minimum'),
            card('closed', '2026-11-15', -100_000),
            card('open', '2026-12-01', -30_000),
            payment(150_000)
        ];
        const november = calculateSurplus(NOVEMBER, rows, COMPLETE);
        const result = december(...rows);
        expect(result).toMatchObject({ expensesMinor: 50_000, undetailedCardMinor: 20_000, status: 'partial' });
        expect(november.expensesMinor + result.expensesMinor).toBe(250_000);
    });

    it('does not reopen a paid bill when a refund posts after payment', () => {
        const rows = [
            salary(),
            card('shop', '2026-12-02', -250_000),
            payment(),
            { ...card('refund', '2026-12-13', 250_000), normalizedDescription: 'ESTORNO SHOP' }
        ];
        expect(december(...rows)).toMatchObject({ expensesMinor: 0, undetailedCardMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('conta só o excesso de um pagamento e mantém a dívida quando falta pagar', () => {
        const purchase = card('shop', '2026-11-20', -180_000);
        const excess = december(salary(), payment(), purchase);
        expect(excess).toMatchObject({
            status: 'partial',
            reasons: ['card_total_mismatch'],
            expensesMinor: 70_000,
            savedMinor: 430_000,
            undetailedCardMinor: 70_000
        });
        expect(excess.entries[1]).toMatchObject({
            kind: 'card_payment',
            amountMinor: -250_000,
            countedMinor: -70_000,
            cardIssue: 'card_total_mismatch'
        });
        expect(december(salary(), payment(150_000), purchase)).toMatchObject({
            status: 'partial',
            reasons: ['card_total_mismatch'],
            expensesMinor: 0,
            savedMinor: 500_000,
            undetailedCardMinor: 0
        });
    });

    it('exclui da dívida compras anteriores aos 45 dias de histórico bancário e compras futuras', () => {
        expect(december(salary(), payment(), card('shop', '2026-06-15', -250_000))).toMatchObject({
            status: 'partial',
            expensesMinor: 250_000,
            savedMinor: 250_000
        });
        expect(december(salary(), payment(), card('shop', '2026-12-11', -250_000))).toMatchObject({
            status: 'partial',
            expensesMinor: 500_000,
            savedMinor: 0
        });
    });

    it('usa o final para provar a quitação e só exclui do saldo um cartão de fora', () => {
        const identified = { ...payment(), description: 'PAGAMENTO FATURA FINAL 1234' };
        const wrong = { ...card('wrong', '2026-11-28', -250_000, 'other'), institutionName: 'Inter' };
        const right = card('right', '2026-11-28', -95_000);
        expect(december(salary(), identified, wrong)).toMatchObject({ expensesMinor: 250_000, savedMinor: 250_000 });
        expect(december(salary(), identified, wrong, right)).toMatchObject({
            expensesMinor: 0,
            savedMinor: 500_000,
            status: 'partial'
        });
        expect(december(salary(), payment(), wrong, right)).toMatchObject({ expensesMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('uses the matching payment credit to identify a card, without treating the credit as income or proof of purchases', () => {
        const credit = { ...card('credit', '2026-12-11', 250_000), categoryKind: 'transfer', categoryKey: 'card_payment' };
        const unrelated = card('other', '2026-11-28', -250_000, 'other');
        expect(december(salary(), payment(), credit, unrelated)).toMatchObject({
            incomeMinor: 500_000,
            unverifiedInflowMinor: 0,
            expensesMinor: 0,
            savedMinor: 500_000,
            status: 'partial'
        });
        expect(december(salary(), payment(), credit, card('shop', '2026-12-05', -250_000))).toMatchObject({
            expensesMinor: 250_000,
            savedMinor: 250_000,
            status: 'certain'
        });
    });

    it('usa o saldo conjunto mesmo com banco citado e exige prova no cartão', () => {
        const known = { ...card('one', '2026-11-28', -140_000), institutionName: 'Nubank' };
        const other = { ...card('two', '2026-11-28', -190_000, 'other'), institutionName: 'Inter' };
        const named = { ...payment(), normalizedDescription: 'PAGAMENTO FATURA NUBANK' };
        expect(december(salary(), named, known, other)).toMatchObject({
            status: 'partial',
            expensesMinor: 0,
            savedMinor: 500_000,
            undetailedCardMinor: 0,
            reasons: ['card_total_mismatch']
        });
        expect(december(salary(), payment(), known, other)).toMatchObject({
            status: 'partial',
            expensesMinor: 0,
            savedMinor: 500_000,
            undetailedCardMinor: 0,
            reasons: ['ambiguous_card_payment']
        });
    });

    it('adds mismatched partial payments without spending the same purchases twice', () => {
        const rows = [
            salary(),
            card('first', '2026-11-28', -35_000),
            card('second', '2026-12-01', -145_000),
            payment(100_000, '2026-12-05', 'part1'),
            payment(150_000, '2026-12-10', 'part2')
        ];
        const result = december(...rows);
        expect(result).toMatchObject({
            status: 'partial',
            expensesMinor: 215_000,
            savedMinor: 285_000,
            undetailedCardMinor: 70_000,
            reasons: ['card_total_mismatch']
        });
        expect(result.entries.filter((item) => item.kind === 'card_payment').map((item) => item.countedMinor)).toEqual([0, -70_000]);
    });

    it('mantém a compra do ciclo seguinte no mês em que foi feita', () => {
        const items = [card('first', '2026-11-18', -250_000), card('other', '2026-12-05', -60_000)];
        expect(december(salary(), payment(), ...items)).toMatchObject({ expensesMinor: 60_000, savedMinor: 440_000, status: 'certain' });
    });

    it('subtracts a matched refund from the card bill and counts neither side twice', () => {
        const items = [
            card('shop', '2026-12-01', -60_000),
            card('second', '2026-12-03', -40_000),
            { ...card('refund', '2026-12-04', 60_000), normalizedDescription: 'ESTORNO SHOP' }
        ];
        expect(december(salary(), payment(40_000), ...items)).toMatchObject({
            expensesMinor: 40_000,
            savedMinor: 460_000,
            undetailedCardMinor: 0,
            unverifiedInflowMinor: 0,
            status: 'certain'
        });
    });
});

describe('identificação do cartão e fechamento', () => {
    const inter = { ...card('inter', '2026-11-18', -190_000, 'other'), institutionName: 'Banco Inter' };
    const itau = { ...card('itau', '2026-11-18', -250_000), institutionName: 'Itaú' };
    const received = { ...card('paid', '2026-12-14', 250_000), categoryKind: 'transfer', categoryKey: 'card_payment' };

    it.each([
        'PAGAMENTO FATURA INTERNACIONAL',
        'FATURA 10/12/2026 FINAL 1234',
        'DEB AUT FATURA ITAU AG 0341',
        'CARTAO 1234',
        'CARTAO 5502 **** **** 1234',
        '****1234',
        'CARTÃO 2026',
        'CARTAO 2026-12'
    ])('separa banco e final de agência, data e ano em %s', (description) => {
        const debit = { ...payment(), description, normalizedDescription: description };
        expect(december(salary(), debit, inter, itau)).toMatchObject({ expensesMinor: 0, savedMinor: 500_000, status: 'certain' });
    });

    it('outro final conhecido fica fora do saldo, e um final não informado não é outro final', () => {
        const marked = { ...payment(), description: 'PAGAMENTO FATURA FINAL 9999' };
        expect(december(salary(), marked, itau).undetailedCardMinor).toBe(250_000);
        expect(december(salary(), marked, { ...itau, numberLast4: null }).undetailedCardMinor).toBe(0);
        expect(december(salary(), marked, { ...itau, institutionName: null }).undetailedCardMinor).toBe(0);
        expect(december(salary(), { ...payment(), description: 'FATURA ****4321' }, inter, itau).undetailedCardMinor).toBe(0);
        expect(
            december(salary(), { ...payment(), description: 'FINAL 2025' }, { ...inter, numberLast4: '2025' }, itau).undetailedCardMinor
        ).toBe(0);
    });

    it('o crédito de pagamento prevalece por quatro dias mesmo sobre outro final e banco', () => {
        const debit = { ...payment(), description: 'FATURA FINAL 4321', normalizedDescription: 'PAGAMENTO INTER' };
        expect(december(salary(), debit, inter, itau, received)).toMatchObject({ undetailedCardMinor: 0, status: 'certain' });
        expect(december(salary(), debit, inter, itau, { ...received, date: '2026-12-15' })).toMatchObject({
            undetailedCardMinor: 0,
            status: 'partial'
        });
        const unknown = row('boleto', '2026-12-10', -250_000);
        expect(december(salary(), unknown, itau, received).expensesMinor).toBe(0);
        expect(december(salary(), unknown, itau, { ...received, date: '2026-12-15' }).expensesMinor).toBe(250_000);
    });

    it('mantém o aviso do primeiro pagamento mesmo se a soma das duas parciais fecha um dos cartões', () => {
        const first = payment(100_000, '2026-12-06', 'first');
        const second = payment(150_000, '2026-12-10', 'second');
        const expected = { expensesMinor: 0, undetailedCardMinor: 0, status: 'partial', reasons: ['ambiguous_card_payment'] };
        expect(december(salary(), inter, itau, first, second)).toMatchObject(expected);
        expect(december(salary(), inter, itau, first)).toMatchObject(expected);
    });

    it('identifica o saldo de quinze dias atrás mesmo com compras do ciclo seguinte antes do pagamento', () => {
        const closed = card('closed', '2026-11-25', -250_000);
        const open = card('open', '2026-11-26', -10_000);
        expect(december(salary(), closed, open, inter, payment())).toMatchObject({ undetailedCardMinor: 0, status: 'certain' });
    });

    it('mantém a sobra parcial se dois cartões têm o mesmo saldo e o débito não identifica qual foi pago', () => {
        const rows = [
            salary(),
            payment(60_000, '2026-11-10', 'missing'),
            card('first', '2026-11-20', -100_000),
            card('second', '2026-11-20', -100_000, 'other'),
            payment(100_000)
        ];
        const november = calculateSurplus(NOVEMBER, rows, COMPLETE);
        const result = december(...rows);
        expect(result).toMatchObject({ status: 'partial', undetailedCardMinor: 0, reasons: ['ambiguous_card_payment'] });
        expect(november.undetailedCardMinor + result.undetailedCardMinor).toBe(60_000);
    });

    it('inclui no saldo a compra de 600 feita antes do pagamento e avisa quando o total diverge', () => {
        const open = card('open', '2026-12-05', -60_000);
        expect(december(salary(), open, payment())).toMatchObject({ expensesMinor: 250_000, undetailedCardMinor: 190_000 });
        expect(december(salary(), itau, open, payment(251_000))).toMatchObject({
            expensesMinor: 60_000,
            undetailedCardMinor: 0,
            status: 'partial'
        });
        const first = payment(100_000, '2026-12-06', 'first');
        expect(december(salary(), itau, open, first, payment(150_000))).toMatchObject({ expensesMinor: 60_000, undetailedCardMinor: 0 });
    });

    it('liquida cada ciclo uma vez no histórico contínuo, em qualquer ordem de chegada', () => {
        const rows = [
            card('aug1', '2026-08-10', -200_000),
            card('aug2', '2026-08-25', -100_000),
            card('sep1', '2026-09-05', -100_000),
            payment(300_000, '2026-09-10', 'september'),
            card('sep2', '2026-09-25', -100_000),
            card('oct1', '2026-10-05', -100_000),
            payment(200_000, '2026-10-10', 'october'),
            card('oct2', '2026-10-25', -100_000),
            card('nov1', '2026-11-05', -150_000),
            payment(200_000, '2026-11-10', 'november'),
            card('nov2', '2026-11-25', -100_000),
            card('open', '2026-12-05', -50_000),
            payment()
        ];
        expect(december(salary(), ...rows.toReversed())).toMatchObject({
            expensesMinor: 50_000,
            undetailedCardMinor: 0,
            status: 'certain'
        });
    });

    it('mantém o excesso do adiantamento de 500 mesmo com crédito pareado e compra posterior', () => {
        const advance = payment(50_000, '2026-12-01', 'advance');
        const credit = { ...received, date: '2026-12-02', amountMinor: 50_000 };
        const purchase = card('shop', '2026-12-03', -150_000);
        expect(december(salary(), advance, credit, purchase, payment(100_000))).toMatchObject({
            expensesMinor: 200_000,
            savedMinor: 300_000,
            undetailedCardMinor: 50_000,
            status: 'partial'
        });
        expect(december(salary(), advance, purchase, payment(100_000)).undetailedCardMinor).toBe(50_000);
    });
});

describe('saldo único e prova de quitação', () => {
    const purchase = { ...card('loja', '2026-11-18', -180_000), institutionName: 'Itaú' };
    const last = card('segunda', '2026-12-02', -70_000);
    const debit = { ...payment(250_000, '2026-12-09'), description: 'PAGAMENTO FATURA ITAU' };

    it.each([
        'PAGAMENTO EFETUADO',
        'PAGTO COBRANCA',
        'PGTO DEBITO CONTA',
        'PAGAMENTO ONLINE',
        'PAGAMENTO EM CONTA',
        'INCLUSAO DE PAGAMENTO',
        'PAGAMENTO RECEBIDO',
        'LIQUIDACAO'
    ])('pareia o crédito sem categoria %s sem apagar despesas nem reabrir a dívida', (description) => {
        const credit = { ...card('credit', '2026-12-10', 250_000), description, normalizedDescription: description };
        const rent = row('aluguel', '2026-12-20', -230_000, { categoryKind: 'expense' });
        const next = card('mercado', '2027-01-01', -250_000);
        const rows = [salary(), purchase, last, debit, credit, rent, next, payment(250_000, '2027-01-10', 'jan')];
        const result = december(...rows);
        expect(result).toMatchObject({ expensesMinor: 300_000, savedMinor: 200_000, undetailedCardMinor: 0, status: 'certain' });
        expect(result.entries.map((item) => item.transactionId)).not.toContain('credit');
        expect(calculateSurplus('2027-01', rows, COMPLETE)).toMatchObject({ expensesMinor: 250_000, undetailedCardMinor: 0 });
    });

    it('abate o crédito de pagamento sem par uma única vez e nunca o registra como devolução', () => {
        const credit = { ...card('credit', '2026-12-03', 250_000), normalizedDescription: 'PAGAMENTO ONLINE' };
        const rows = [salary(), purchase, last, credit];
        expect(december(...rows)).toMatchObject({ expensesMinor: 70_000, status: 'certain' });
        expect(december(...rows, payment())).toMatchObject({ expensesMinor: 320_000, undetailedCardMinor: 250_000, status: 'partial' });
    });

    it('preserva o crédito de um estorno entre fechamento e vencimento para a fatura seguinte', () => {
        const refund = { ...card('refund', '2026-12-05', 70_000), normalizedDescription: 'ESTORNO SEGUNDA' };
        const credit = { ...card('credit', '2026-12-10', 250_000), normalizedDescription: 'PAGAMENTO RECEBIDO' };
        const next = card('new', '2026-12-15', -100_000);
        const rows = [salary(), purchase, last, refund, payment(), credit, next, payment(30_000, '2027-01-10', 'jan')];
        expect(december(...rows)).toMatchObject({ status: 'certain', expensesMinor: 100_000, undetailedCardMinor: 0 });
        expect(calculateSurplus('2027-01', rows, COMPLETE)).toMatchObject({ expensesMinor: 0, undetailedCardMinor: 0, reasons: [] });
    });

    it.each([null, 'Itaucard'])('aceita o cartão de instituição não reconhecida %s quando o débito cita o Itaú', (institutionName) => {
        const first = { ...purchase, institutionName };
        expect(december(salary(), first, last, debit)).toMatchObject({ expensesMinor: 70_000, undetailedCardMinor: 0, status: 'certain' });
    });

    it('mantém o mês do mínimo e o anterior parciais até a quitação exata, mesmo com todas as compras lançadas', () => {
        const october = row('out', '2026-10-02', 500_000, { categoryKind: 'income' });
        const november = row('nov', '2026-11-02', 500_000, { categoryKind: 'income' });
        const rows = [
            october,
            november,
            salary(),
            card('loja', '2026-10-20', -200_000),
            payment(30_000, '2026-11-10', 'minimo'),
            card('mercado', '2026-11-28', -100_000),
            card('roupa', '2026-12-01', -50_000),
            payment(300_000)
        ];
        expect(december(...rows)).toMatchObject({ expensesMinor: 50_000, status: 'partial', undetailedCardMinor: 0 });
        for (const month of ['2026-10', NOVEMBER]) {
            expect(calculateSurplus(month, rows, COMPLETE)).toMatchObject({ status: 'partial', reasons: ['card_total_mismatch'] });
            const settled = [...rows, payment(20_000, '2026-12-12', 'saldo')];
            expect(calculateSurplus(month, settled, COMPLETE)).toMatchObject({ status: 'certain', reasons: [] });
        }
    });

    it('não congela o saldo no primeiro pagamento ambíguo entre dois cartões', () => {
        const rows = [
            salary(),
            card('a', '2026-11-10', -100_000),
            card('b', '2026-11-10', -100_000, 'other'),
            card('c', '2026-11-28', -200_000),
            payment(100_000, '2026-12-01', 'first'),
            payment(150_000)
        ];
        expect(december(...rows)).toMatchObject({ status: 'partial', expensesMinor: 0, undetailedCardMinor: 0 });
    });

    it('inclui o dia 45 e exclui o dia 46 antes do primeiro lançamento bancário', () => {
        const first = card('debt', '2026-10-18', -250_000);
        expect(december(salary(), first, payment())).toMatchObject({ status: 'certain', undetailedCardMinor: 0 });
        expect(december(salary(), { ...first, date: '2026-10-17' }, payment())).toMatchObject({
            status: 'partial',
            undetailedCardMinor: 250_000
        });
    });

    it('conta inteiro o cartão nunca importado sem consumir o saldo do cartão conhecido', () => {
        const missing = { ...payment(60_000, '2026-12-07', 'missing'), description: 'PAGAMENTO FATURA NUBANK' };
        const result = december(salary(), purchase, last, missing, debit);
        expect(result).toMatchObject({ status: 'partial', expensesMinor: 130_000, undetailedCardMinor: 60_000 });
        expect(result.entries.slice(-2)).toMatchObject([{ countedMinor: -60_000 }, { countedMinor: 0, cardIssue: null }]);
    });
});
