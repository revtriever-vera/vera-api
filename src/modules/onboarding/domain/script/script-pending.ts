import { PORTFOLIO_STEPS } from './portfolio/portfolio.types';
import { SPENDING_STEPS } from './spending/spending.types';
import { WELCOME_STEPS } from './script.types';

export const SETUP_PENDING_PREFIX: string = 'setup.';

const CHOOSE_LABEL: string = 'Configuração: escolher o que acompanhar';

const STEP_PENDING_LABELS: Readonly<Record<string, string>> = {
    [WELCOME_STEPS.modules]: CHOOSE_LABEL,
    [WELCOME_STEPS.explain]: CHOOSE_LABEL,
    [PORTFOLIO_STEPS.sources]: 'Investimentos: trazer os investimentos',
    [PORTFOLIO_STEPS.b3File]: 'Investimentos: mandar a Negociação da B3',
    [PORTFOLIO_STEPS.b3Movement]: 'Investimentos: mandar a Movimentação da B3',
    [PORTFOLIO_STEPS.extBroker]: 'Investimentos: escolher a corretora no exterior',
    [PORTFOLIO_STEPS.extFile]: 'Investimentos: mandar o extrato do exterior',
    [PORTFOLIO_STEPS.cryptoExchange]: 'Investimentos: escolher onde está a cripto',
    [PORTFOLIO_STEPS.cryptoFile]: 'Investimentos: mandar o CSV da exchange',
    [PORTFOLIO_STEPS.cryptoPrint]: 'Investimentos: mandar o print da carteira de cripto',
    [PORTFOLIO_STEPS.bankFixed]: 'Investimentos: cadastrar a renda fixa do banco',
    [PORTFOLIO_STEPS.target]: 'Investimentos: definir a carteira-alvo',
    [SPENDING_STEPS.spendPath]: 'Gastos: trazer as transações',
    [SPENDING_STEPS.pluggySecret]: 'Gastos: salvar as chaves da sincronização automática',
    [SPENDING_STEPS.pluggyWidget]: 'Gastos: conectar os bancos pelo Open Finance',
    [SPENDING_STEPS.pluggyRange]: 'Gastos: escolher o período dos gastos',
    [SPENDING_STEPS.statementBank]: 'Gastos: escolher o banco do extrato',
    [SPENDING_STEPS.statement]: 'Gastos: mandar o extrato do banco',
    [SPENDING_STEPS.goal]: 'Gastos: definir a meta de economia'
};

export function setupPendingKeyOf(step: string): string {
    return `${SETUP_PENDING_PREFIX}${step}`;
}

export function stepPendingLabelOf(step: string): string | undefined {
    return STEP_PENDING_LABELS[step];
}

export function setupStepOf(key: string): string | null {
    return key.startsWith(SETUP_PENDING_PREFIX) ? key.slice(SETUP_PENDING_PREFIX.length) : null;
}
