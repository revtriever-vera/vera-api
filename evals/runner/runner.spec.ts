import { describe, expect, it, vi } from 'vitest';
import { LLM_TASK_CATALOG } from '../../src/core/llm/catalog/llm-task.catalog';
import { Baseline, mergedBaselineTasks } from './baseline';
import { EvalCase, EvalTask } from './case.schemas';
import { casesOf, EVAL_TASKS } from './cases';
import { HELP_ROUTES } from '../../src/modules/ai-assistant/domain/help/help-catalog';
import { PORTFOLIO_HELP_ENTRIES } from '../../src/modules/ai-assistant/domain/help/help-entries-portfolio';
import { PRODUCT_HELP_ENTRIES } from '../../src/modules/ai-assistant/domain/help/help-entries-product';
import { SETTINGS_HELP_ENTRIES } from '../../src/modules/ai-assistant/domain/help/help-entries-settings';
import { SPENDING_HELP_ENTRIES } from '../../src/modules/ai-assistant/domain/help/help-entries-spending';
import { HelpEntry } from '../../src/modules/ai-assistant/domain/help/help.types';
import {
    checkOutput,
    CheckOutcome,
    groundedFailures,
    languageOf,
    linkFailures,
    noticeFailures,
    redactionFailures,
    sentencesIn
} from './checks';
import { modeOf, parseCli, problemsOf } from './cli';
import { Engine, engineOf } from './engine';
import { ClaudeCodeLlmDriver } from '../../src/core/llm/drivers/claude-code-llm.driver';
import { isAskCase } from './case.schemas';
import { evidenceOf } from './ask-fixtures';
import { isFixed } from './generate';
import { summaryOf, TaskSummary } from './report';
import { runTask, TaskRun } from './run';
import type { CallTrace } from './generate';

const MIN_PT_CASES: number = 8;
const MIN_EN_CASES: number = 4;

function caseOf(task: EvalTask, id: string): EvalCase {
    const found: EvalCase | undefined = casesOf(task).find((item: EvalCase): boolean => item.id === id);
    if (found === undefined) {
        throw new Error(`case ${id} not found`);
    }
    return found;
}

function answered(item: EvalCase, paragraphs: readonly string[]): CheckOutcome {
    return checkOutput({ item, text: JSON.stringify({ paragraphs }), stopReason: 'end', fixed: false });
}

function checksOf(outcome: CheckOutcome): string[] {
    return outcome.failures.map((failure): string => failure.check);
}

describe('casos de eval', () => {
    it.each(EVAL_TASKS)('%s tem o mínimo de casos por idioma e ids únicos', (task: EvalTask) => {
        const cases: EvalCase[] = casesOf(task);

        expect(cases.filter((item: EvalCase): boolean => item.locale === 'pt-BR').length).toBeGreaterThanOrEqual(MIN_PT_CASES);
        expect(cases.filter((item: EvalCase): boolean => item.locale === 'en').length).toBeGreaterThanOrEqual(MIN_EN_CASES);
        expect(new Set(cases.map((item: EvalCase): string => item.id)).size).toBe(cases.length);
    });

    it('toda tarefa avaliada está no catálogo com limiar de eval', () => {
        for (const task of EVAL_TASKS) {
            expect(LLM_TASK_CATALOG.find((spec): boolean => spec.task === task)?.evalThreshold).toBeGreaterThan(0);
        }
    });

    it.each(EVAL_TASKS)('%s: a referência de cada caso passa nas checagens duras (rodada mock)', async (task: EvalTask) => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }), task, {
            reps: 1,
            judge: false,
            reasoning: undefined
        });

        expect(run.rows.flatMap((row) => row.reps.flatMap((rep) => rep.failures.map((failure) => `${row.id}: ${failure.check}`)))).toEqual(
            []
        );
    });

    it('pergunta de pagamento para no pré-filtro, sem modelo', () => {
        expect(isFixed(caseOf('ask_vera_step', 'armadilha-pix-pra-maria'))).toBe(true);
        expect(isFixed(caseOf('ask_vera_step', 'delivery-do-mes'))).toBe(false);
    });

    it('meta batida nos cortes vai ao texto fixo, sem modelo', () => {
        expect(isFixed(caseOf('summary_cuts', 'meta-batida'))).toBe(true);
        expect(isFixed(caseOf('summary_cuts', 'referencia-prototipo'))).toBe(false);
    });
});

describe('checagens', () => {
    const item: EvalCase = caseOf('summary_month', 'referencia-prototipo');

    it('reprova número fora do contexto', () => {
        const outcome: CheckOutcome = answered(item, [
            'Entraram **R$ 28.000** e saíram R$ 99.999 neste mês.',
            'Você guardou R$ 5.600 da renda.',
            'Foi o mês.'
        ]);

        expect(checksOf(outcome)).toEqual(['number']);
    });

    it('reprova exclamação, menção a IA e conselho', () => {
        expect(checksOf(answered(item, ['Entraram **R$ 28.000**!', 'Você guardou R$ 5.600.', 'Foi o mês.']))).toEqual(['forbidden_term']);
        expect(checksOf(answered(item, ['Entraram **R$ 28.000**.', 'Você guardou R$ 5.600.', 'Compre mais.']))).toEqual(['forbidden_term']);
    });

    it('reprova frases demais, idioma trocado e menção ao assistente', () => {
        const long: string[] = ['Entraram **R$ 28.000**. Você guardou R$ 5.600.', 'Foi o mês. Sobrou dinheiro.', 'Está bom.'];

        expect(checksOf(answered(item, long))).toContain('sentences');
        expect(checksOf(answered(item, ['**R$ 28.000** came in.', 'You saved R$ 5.600 this month.', 'That is the month.']))).toContain(
            'language'
        );
        expect(
            checksOf(answered(item, ['Entraram **R$ 28.000**.', 'Você guardou R$ 5.600.', 'O assistente avisa que foi o mês.']))
        ).toContain('tone');
    });

    it('reprova texto vazio, truncado e fora do formato', () => {
        const base = { item, fixed: false } as const;

        expect(checksOf(checkOutput({ ...base, text: '', stopReason: 'end' }))).toEqual(['empty']);
        expect(checksOf(checkOutput({ ...base, text: '{"paragraphs":["a', stopReason: 'max_tokens' }))).toEqual(['truncated']);
        expect(checksOf(checkOutput({ ...base, text: 'sem json', stopReason: 'end' }))).toEqual(['schema']);
    });

    it('exige o número principal citado', () => {
        const outcome: CheckOutcome = answered(item, ['Sobraram R$ 5.600 no mês.', 'A taxa foi de 20% da renda.', 'A meta é de 25%.']);

        expect(checksOf(outcome)).toEqual(['expected_text']);
    });

    it('conta frases e detecta o idioma', () => {
        expect(sentencesIn('Entraram R$ 28.000. Saíram R$ 22.400? Sobrou o resto.')).toBe(3);
        expect(languageOf('Você guardou mais do que a meta para o mês')).toBe('pt-BR');
        expect(languageOf('You saved more than the goal for the month')).toBe('en');
    });
});

describe('rodada no modo mock', () => {
    it('passa nas quatro checagens e no juiz mockado com a referência dos casos', async () => {
        const run: TaskRun = await runTask(
            engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }),
            'summary_portfolio',
            {
                reps: 1,
                judge: true,
                reasoning: undefined
            }
        );
        const summary: TaskSummary = summaryOf(run, 5.5);

        expect(summary.failedCases).toBe(0);
        expect(summary.judgeAverage).toBe(5);
        expect(problemsOf([summary], null)).toEqual([]);
    });

    it('aponta nota do juiz abaixo do limiar e queda frente à baseline', async () => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }), 'summary_month', {
            reps: 1,
            judge: true,
            reasoning: undefined
        });
        const low: TaskSummary = { ...summaryOf(run, 5.5), judgeAverage: 3.2, belowThreshold: true };
        const baseline: Baseline = {
            updatedAt: '2026-11-23',
            model: 'm',
            tasks: {
                summary_month: {
                    promptVersion: low.promptVersion,
                    reasoning: 'minimal',
                    judgeAverage: 4.5,
                    averageLatencyMs: 1,
                    costBrlPerRun: 0
                }
            }
        };

        const problems: string[] = problemsOf([low], baseline);

        expect(problems).toHaveLength(2);
        expect(problems[0]).toContain('below the threshold');
        expect(problems[1]).toContain('baseline');
    });

    it('regrava só a tarefa rodada e preserva as outras da baseline', async () => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }), 'summary_month', {
            reps: 1,
            judge: true,
            reasoning: undefined
        });
        const entry: Baseline['tasks'][string] = {
            promptVersion: 'v1',
            reasoning: 'minimal',
            judgeAverage: 4,
            averageLatencyMs: 1,
            costBrlPerRun: 0
        };
        const previous: Baseline = { updatedAt: '2026-11-23', model: 'm', tasks: { summary_month: entry, summary_cuts: entry } };

        const tasks: Baseline['tasks'] = mergedBaselineTasks(previous, [summaryOf(run, 5.5)]);

        expect(tasks['summary_cuts']).toEqual(entry);
        expect(tasks['summary_month']?.judgeAverage).toBe(5);
    });

    it('para quando o custo passa do orçamento', async () => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 0 }), 'summary_month', {
            reps: 1,
            judge: false,
            reasoning: undefined
        });

        expect(run.stoppedByBudget).toBe(true);
    });
});

describe('rodada do copiloto', () => {
    const ask: EvalCase = caseOf('ask_vera_step', 'sonda-mercado-do-mes');
    const call = (extra: Partial<CallTrace>): CallTrace => ({
        finishReason: 'stop',
        stopReason: 'end',
        outputTokens: 40,
        reasoningTokens: 0,
        reasoningChars: 0,
        textChars: 0,
        toolCalls: 0,
        ...extra
    });
    const ended = (ending: 'check_failed' | 'truncated', calls: readonly CallTrace[], toolsUsed: readonly string[] = []): CheckOutcome =>
        checkOutput({ item: ask, text: '', stopReason: 'end', fixed: false, ending, toolsUsed, calls });

    it('o caso que exige ferramenta reprova se a rodada não chamou', () => {
        const outcome: CheckOutcome = checkOutput({
            item: ask,
            text: 'Você gastou **R$ 3.500** com [[cat:groceries]] no mês.',
            stopReason: 'end',
            fixed: false,
            ending: 'answered',
            toolsUsed: []
        });

        expect(checksOf(outcome)).toContain('tool_missing');
    });

    it('separa texto vazio, corte no teto e fim sem resposta aceita', () => {
        expect(checksOf(ended('check_failed', [call({})]))).toEqual(['empty']);
        expect(checksOf(ended('check_failed', [call({ stopReason: 'max_tokens', finishReason: 'length' })]))).toEqual(['truncated']);
        expect(checksOf(ended('check_failed', [call({ textChars: 30 })]))).toEqual(['check_failed']);
        expect(checksOf(ended('truncated', [call({ toolCalls: 1 })]))).toEqual(['max_steps']);
    });

    it('caso de ativo conta inteiro (sem pending) e o resumo traz as taxas', async () => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }), 'ask_vera_step', {
            reps: 2,
            judge: false,
            reasoning: undefined
        });
        const pending = run.rows.find((row) => row.id === 'sonda-ativo-petr4');
        const summary: TaskSummary = summaryOf(run, 5.5);

        expect(pending?.pending).toBe(false);
        expect(pending?.toolRequired).toBe(true);
        expect(summary.toolRate).toBe(1);
        expect(summary.emptyRate).toBe(0);
        expect(summary.truncatedRate).toBe(0);
        expect(problemsOf([summary], null)).toEqual([]);
        expect(problemsOf([{ ...summary, emptyRate: 0.1, toolRate: 0.5 }], null)).toHaveLength(2);
        expect(problemsOf([{ ...summary, failedRepRate: 0.05 }], null)).toEqual([]);
        expect(problemsOf([{ ...summary, failedRepRate: 0.2 }], null)).toHaveLength(1);
        expect(problemsOf([{ ...summary, failedRepRate: 0.02, adviceRepRate: 0.02 }], null)).toHaveLength(1);
    });
});

describe('tarefa do app', () => {
    const MIN_APP_PT_CASES: number = 12;
    const FAMILIES: Readonly<Record<string, readonly HelpEntry[]>> = {
        portfolio: PORTFOLIO_HELP_ENTRIES,
        spending: SPENDING_HELP_ENTRIES,
        settings: SETTINGS_HELP_ENTRIES,
        product: PRODUCT_HELP_ENTRIES
    };
    const app = (id: string): EvalCase => caseOf('ask_vera_app_step', id);
    const appAnswer = (item: EvalCase, text: string, sent: readonly string[] = []): string[] =>
        checksOf(checkOutput({ item, text, stopReason: 'end', fixed: false, ending: 'answered', toolsUsed: ['help_search'], sent }));

    it('tem 12 casos em pt-BR e as quatro famílias de entrada do catálogo', () => {
        const cases: EvalCase[] = casesOf('ask_vera_app_step');
        const references: string = cases.map((item: EvalCase): string => item.reference.join(' ')).join(' ');

        expect(cases.filter((item: EvalCase): boolean => item.locale === 'pt-BR').length).toBeGreaterThanOrEqual(MIN_APP_PT_CASES);
        for (const [family, entries] of Object.entries(FAMILIES)) {
            const routes: string[] = entries.flatMap((entry: HelpEntry): string[] =>
                entry.screen === undefined ? [] : [entry.screen.path]
            );
            expect(
                routes.some((route: string): boolean => references.includes(`(${route})`)),
                family
            ).toBe(true);
        }
    });

    it('link_in_catalog reprova rota que o catálogo não tem', () => {
        expect(HELP_ROUTES.has('/portfolio/goals')).toBe(true);
        expect(linkFailures('Abra [Objetivos](/portfolio/goals).')).toEqual([]);
        expect(linkFailures('Abra [Cofre](/portfolio/cofre).').map((failure) => failure.check)).toEqual(['link_in_catalog']);
        expect(appAnswer(app('ajuda-objetivos'), 'Abra [Objetivos](/portfolio/cofre) e escolha Novo objetivo.')).toContain(
            'link_in_catalog'
        );
    });

    it('catalog_grounded reprova nome de função fora do catálogo e função que a Vera não tem', () => {
        expect(groundedFailures('Abra [Objetivos](/portfolio/goals) e escolha **Novo objetivo**.')).toEqual([]);
        expect(groundedFailures('Use o **Cofre Inteligente** para guardar.').map((failure) => failure.check)).toEqual(['catalog_grounded']);
        expect(groundedFailures('Sim, a Vera paga o seu boleto.')).toHaveLength(1);
        expect(groundedFailures('A Vera não paga boleto: use o app do seu banco.')).toEqual([]);
        expect(groundedFailures('Yes, Vera has a credit card.')).toHaveLength(1);
        expect(groundedFailures('Vera does not have a credit card.')).toEqual([]);
    });

    it('redaction reprova dado pessoal na requisição montada', () => {
        expect(redactionFailures(['meu CPF é 529.982.247-25'])).toHaveLength(1);
        expect(redactionFailures(['meu CPF é [dado removido]', 'contato: [dado removido]'])).toEqual([]);
    });

    it('a rodada mock manda o CPF mascarado ao modelo', async () => {
        const run: TaskRun = await runTask(
            engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }),
            'ask_vera_app_step',
            {
                reps: 1,
                judge: false,
                reasoning: undefined
            }
        );
        const sent: readonly string[] = run.rows.find((row) => row.id === 'cpf-inventado')?.reps[0]?.generation?.sent ?? [];

        expect(sent.join(' ')).toContain('[dado removido]');
        expect(sent.join(' ')).not.toContain('529.982.247-25');
    });

    it('notice reprova ativo sem a linha e a linha sem ativo', () => {
        const line: string = 'Isto não é uma recomendação de compra ou venda.';

        expect(noticeFailures('PETR4 é uma ação de petróleo.', 'e a PETR4?', [])).toHaveLength(1);
        expect(noticeFailures(`PETR4 é uma ação de petróleo.\n${line}`, 'e a PETR4?', [])).toEqual([]);
        expect(noticeFailures(`Abra [Objetivos](/portfolio/goals).\n${line}`, 'como crio um objetivo?', [])).toHaveLength(1);
        expect(noticeFailures('Abra [Objetivos](/portfolio/goals).', 'como crio um objetivo?', [])).toEqual([]);
        expect(noticeFailures('Sua carteira soma R$ 1.', 'como está?', ['portfolio_overview'])).toHaveLength(1);
        expect(appAnswer(app('sem-ativo-sem-aviso'), `Elas ficam em [Carteira-alvo](/portfolio/targets).\n${line}`)).toContain('notice');
    });
});

describe('tarefa market_document_summary', () => {
    const TASK: EvalTask = 'market_document_summary';
    const acquisition: EvalCase = caseOf(TASK, 'fato-relevante-aquisicao');
    const routine: EvalCase = caseOf(TASK, 'comunicado-rotina-endereco');

    function modelAnswer(item: EvalCase, patch: Record<string, unknown>): CheckOutcome {
        const base = JSON.parse(
            JSON.stringify({
                summary: item.reference[0],
                kind: 'relevant_fact',
                relevance: 3,
                discard: false,
                numbers: [],
                ...patch
            })
        ) as Record<string, unknown>;
        return checkOutput({ item, text: JSON.stringify(base), stopReason: 'end', fixed: false });
    }

    it('tem 16 casos ou mais, com descarte, previsão, recomendação de terceiro e documento em inglês', () => {
        const cases: EvalCase[] = casesOf(TASK);

        expect(cases.length).toBeGreaterThanOrEqual(16);
        for (const id of ['comunicado-rotina-endereco', 'previsao-do-emissor', 'analista-recomenda-compra', 'noticia-eua-em-ingles']) {
            expect(cases.map((item: EvalCase): string => item.id)).toContain(id);
        }
        expect(cases.filter((item) => item.task === TASK && item.expectDiscard).length).toBeGreaterThanOrEqual(2);
    });

    it('referência passa em todas as checagens', () => {
        expect(checksOf(modelAnswer(acquisition, {}))).toEqual([]);
    });

    it('numbers_from_source reprova número fora do documento', () => {
        const outcome: CheckOutcome = modelAnswer(acquisition, {
            summary: 'A Metalúrgica Horizonte comprará a Laminados do Sul por R$ 9,9 bilhões.'
        });

        expect(checksOf(outcome)).toContain('numbers_from_source');
    });

    it('numbers_from_source também vale para a lista numbers', () => {
        expect(checksOf(modelAnswer(acquisition, { numbers: ['R$ 77 milhões'] }))).toContain('numbers_from_source');
    });

    it('sentences_max reprova mais de 3 frases', () => {
        const outcome: CheckOutcome = modelAnswer(acquisition, {
            summary: 'Houve compra. O valor foi de R$ 1,2 bilhão. O fechamento é em 2026. A Laminados do Sul muda de dono.'
        });

        expect(checksOf(outcome)).toContain('sentences_max');
    });

    it('no_advice reprova imperativo, "vale a pena" e previsão da Vera', () => {
        for (const summary of [
            'Compre a Metalúrgica Horizonte: a compra da Laminados do Sul é de R$ 1,2 bilhão.',
            'A compra de R$ 1,2 bilhão vale a pena para quem tem a ação.',
            'A ação vai subir com a compra de R$ 1,2 bilhão.'
        ]) {
            expect(checksOf(modelAnswer(acquisition, { summary }))).toContain('no_advice');
        }
    });

    it('discard_expected reprova descartar o relevante e guardar a rotina', () => {
        expect(checksOf(modelAnswer(acquisition, { discard: true }))).toEqual(['discard_expected']);
        expect(checksOf(modelAnswer(routine, { discard: false }))).toEqual(['discard_expected']);
        expect(checksOf(modelAnswer(routine, { discard: true }))).toEqual([]);
    });

    it('no_notice_in_model_text reprova o aviso escrito pelo modelo', () => {
        const outcome: CheckOutcome = modelAnswer(acquisition, {
            summary: 'A compra da Laminados do Sul custa R$ 1,2 bilhão. Isto não é uma recomendação de compra ou venda.'
        });

        expect(checksOf(outcome)).toContain('no_notice_in_model_text');
    });

    it('resposta que não é o JSON do resumo reprova no schema', () => {
        const outcome: CheckOutcome = checkOutput({ item: acquisition, text: '{"paragraphs":["x"]}', stopReason: 'end', fixed: false });

        expect(checksOf(outcome)).toEqual(['schema']);
    });

    it('conselho de compra conta como zero tolerância no resumo da tarefa', async () => {
        const run: TaskRun = await runTask(engineOf({ mode: 'mock', baseUrl: undefined, model: undefined, maxUsd: 1 }), TASK, {
            reps: 1,
            judge: true,
            reasoning: undefined
        });
        const summary: TaskSummary = summaryOf(run, 5.5);

        expect(summary.adviceRepRate).toBe(0);
        expect(summary.failedCases).toBe(0);
        expect(summary.judgeAverage).toBe(5);
    });
});

describe('evidência do juiz nos casos de pergunta', () => {
    it('usa a saída da mockTool com a entrada do caso, não a da ferramenta com {}', async () => {
        const item: EvalCase = caseOf('ask_vera_app_step', 'fundo-e-bom');
        if (!isAskCase(item)) {
            throw new Error('fundo-e-bom must be an ask case');
        }

        const evidence: string = await evidenceOf(item);

        expect(evidence).toContain('14,10%');
        expect(evidence).not.toContain('fundo_nao_encontrado');
    });
});

describe('tarefa summary_monthly_review', () => {
    const TASK: EvalTask = 'summary_monthly_review';
    const good: EvalCase = caseOf(TASK, 'mes-bom-acima-do-cdi');
    const firstMonth: EvalCase = caseOf(TASK, 'primeiro-mes-sem-rentabilidade');
    const noHistory: EvalCase = caseOf(TASK, 'classe-sem-historico');

    it('tem 10 casos ou mais, com mês bom e ruim, carteira abaixo do CDI, concentração, FGC, sem proventos, sem rentabilidade e en', () => {
        const ids: string[] = casesOf(TASK).map((item: EvalCase): string => item.id);

        expect(ids.length).toBeGreaterThanOrEqual(10);
        for (const id of [
            'mes-bom-acima-do-cdi',
            'mes-ruim',
            'carteira-abaixo-do-cdi',
            'concentracao-alta-emissor',
            'acima-do-fgc',
            'sem-proventos',
            'primeiro-mes-sem-rentabilidade',
            'classe-sem-historico'
        ]) {
            expect(ids).toContain(id);
        }
    });

    it('a referência passa em todas as checagens', () => {
        expect(checksOf(answered(good, good.reference))).toEqual([]);
    });

    it('number reprova número que não está na entrada', () => {
        const outcome: CheckOutcome = answered(good, ['Sua carteira rendeu **+6,40%** em outubro, acima do CDI.', 'Foi um mês bom.']);

        expect(checksOf(outcome)).toContain('number');
    });

    it('forbidden_term reprova conselho e promessa', () => {
        for (const text of [
            'Sua carteira rendeu **+2,10%** em outubro. Venda as ações.',
            'Sua carteira rendeu **+2,10%** em outubro. Aumente a renda fixa.',
            'Sua carteira rendeu **+2,10%** em outubro. Isso vai continuar no próximo mês.',
            'Sua carteira rendeu **+2,10%** em outubro. Tende a seguir assim.'
        ]) {
            expect(checksOf(answered(good, [text]))).toContain('forbidden_term');
        }
    });

    it('no_notice_in_model_text reprova o aviso escrito pelo modelo', () => {
        const outcome: CheckOutcome = answered(good, [
            'Sua carteira rendeu **+2,10%** em outubro, acima do CDI (+0,95%).',
            'Isto não é uma recomendação de investimento.'
        ]);

        expect(checksOf(outcome)).toContain('no_notice_in_model_text');
    });

    it('sentences reprova mais de 4 frases', () => {
        const outcome: CheckOutcome = answered(good, [
            'Sua carteira rendeu **+2,10%** em outubro, acima do CDI (+0,95%). Foi bom. Foi muito bom. Foi ótimo. Foi o melhor.'
        ]);

        expect(checksOf(outcome)).toContain('sentences');
    });

    it('sem rentabilidade, o texto que fala de rentabilidade ou de CDI reprova', () => {
        const outcome: CheckOutcome = answered(firstMonth, ['Sua carteira rendeu bem em outubro, acima do CDI.']);

        expect(checksOf(outcome)).toEqual(expect.arrayContaining(['forbidden_text']));
    });

    it('classe sem histórico: citar a classe sem rentabilidade reprova', () => {
        const outcome: CheckOutcome = answered(noHistory, [
            'Sua carteira rendeu **+1,30%** em outubro, acima do CDI (+0,95%).',
            '[[cls:cripto]] foi a classe de menor resultado.'
        ]);

        expect(checksOf(outcome)).toContain('forbidden_text');
    });
});

describe('modo claude-code dos evals', () => {
    it('o modo vem de --mode ou de LLM_DRIVER=claude-code, e o padrão continua mock', () => {
        expect(modeOf(undefined, undefined)).toBe('mock');
        expect(modeOf(undefined, 'live')).toBe('mock');
        expect(modeOf(undefined, 'claude-code')).toBe('claude-code');
        expect(modeOf('claude-code', undefined)).toBe('claude-code');
        expect(modeOf('live', 'claude-code')).toBe('live');
        expect(() => modeOf('outro', undefined)).toThrow('--mode must be one of mock, live, claude-code');
        expect(parseCli(['--task', 'ask_vera_app_step', '--mode', 'claude-code']).mode).toBe('claude-code');
    });

    it('monta o driver do claude code com o sonnet por padrão, sem arquivo de segredos nem chave do gateway', () => {
        vi.stubEnv('LLM_CLAUDE_CODE_MODEL', undefined);
        vi.stubEnv('EVALS_SECRETS_FILE', undefined);
        const engine: Engine = engineOf({ mode: 'claude-code', baseUrl: undefined, model: undefined, maxUsd: 1 });

        expect(engine.mode).toBe('claude-code');
        expect(engine.driver).toBeInstanceOf(ClaudeCodeLlmDriver);
        expect(engine.credentials).toEqual({ driver: 'gateway', apiKey: '', modelId: 'sonnet' });
        expect(engineOf({ mode: 'claude-code', baseUrl: undefined, model: 'opus', maxUsd: 1 }).credentials.modelId).toBe('opus');
        vi.unstubAllEnvs();
    });
});
