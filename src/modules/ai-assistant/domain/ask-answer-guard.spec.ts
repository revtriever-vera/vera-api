import { describe, expect, it } from 'vitest';
import { AiTextRenderer } from './context/ai-text-renderer';
import { CHANNEL_PROFILES, ChannelProfile } from './ask-channel-profiles';
import { HELP_ROUTES } from './help/help-catalog';
import { AnswerFacts, AnswerVerdict, guardAnswer, sentencesIn } from './ask-answer-guard';
import { learnRoutesOf } from './study/study-answers';

const FACTS: AnswerFacts = {
    numbers: [3200, 18],
    keys: new Map([['cat:eating_out', { kind: 'cat', name: 'Delivery e restaurantes' }]]),
    assets: new Set(['petr4']),
    links: new Set(['/portfolio/goals', '/spending/cuts'])
};

function check(text: string, profile: ChannelProfile = CHANNEL_PROFILES.whatsapp): AnswerVerdict {
    return guardAnswer({ text, facts: FACTS, locale: 'pt-BR', renderer: new AiTextRenderer(), profile, routes: HELP_ROUTES });
}

describe('guardAnswer', () => {
    it('troca o marcador pelo nome e converte o destaque para o negrito do WhatsApp', () => {
        expect(check('Em setembro foram **R$ 3.200** em [[cat:eating_out]], 18% acima da média.')).toEqual({
            ok: true,
            text: 'Em setembro foram *R$ 3.200* em Delivery e restaurantes, 18% acima da média.'
        });
    });

    it('reprova mais de três frases', () => {
        const verdict: AnswerVerdict = check('Foram R$ 3.200. Subiu 18%. Foi em delivery. Veja de novo.');
        expect(verdict).toMatchObject({ ok: false, check: 'sentences' });
    });

    it('não conta o ponto do milhar como fim de frase', () => {
        expect(sentencesIn('Foram R$ 3.200 em delivery.')).toBe(1);
    });

    it('reprova número que nenhuma ferramenta devolveu', () => {
        expect(check('Foram R$ 9.999 em delivery.')).toMatchObject({ ok: false, check: 'number' });
    });

    it('reprova marcador desconhecido', () => {
        expect(check('Foram R$ 3.200 em [[cat:cinema]].')).toMatchObject({ ok: false, check: 'marker' });
    });

    it('reprova mais de 600 caracteres', () => {
        expect(check(`R$ 3.200 ${'a'.repeat(600)}`)).toMatchObject({ ok: false, check: 'length' });
    });

    it('reprova lista, título, link e código', () => {
        expect(check('- R$ 3.200 em delivery')).toMatchObject({ ok: false, check: 'format' });
        expect(check('# R$ 3.200 em delivery')).toMatchObject({ ok: false, check: 'format' });
        expect(check('Veja [aqui](http://x.y) R$ 3.200')).toMatchObject({ ok: false, check: 'format' });
        expect(check('Foram `R$ 3.200`')).toMatchObject({ ok: false, check: 'format' });
    });

    it('reprova termo proibido e resposta vazia', () => {
        expect(check('Compre PETR4 agora.')).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('  ')).toMatchObject({ ok: false, check: 'length' });
    });

    it('no WhatsApp o ticker da pergunta passa e o inventado reprova', () => {
        expect(check('PETR4 pesa 18% da carteira.')).toMatchObject({ ok: true });
        expect(check('VALE3 pesa 18% da carteira.')).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('Venda suas ações de PETR4.')).toMatchObject({ ok: false, check: 'forbidden_term' });
    });
});

describe('guardAnswer no app', () => {
    const APP: ChannelProfile = CHANNEL_PROFILES.app;

    it('aceita a negação de leitura exclusiva ao explicar o registro com confirmação', () => {
        expect(check('Eu não só leio seus dados, também posso lançar um gasto com sua confirmação.', APP)).toMatchObject({ ok: true });
        expect(check('Não **apenas leio** os seus dados. Também registro gastos com sua confirmação.', APP)).toMatchObject({ ok: true });
    });

    it('recusa a resposta curta de leitura exclusiva', () => {
        expect(check('Só leio.', APP)).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('**Só leio**', APP)).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('Só leio os arquivos que você envia.', APP)).toMatchObject({ ok: true });
    });

    it('recusa a descrição de leitura exclusiva sem bloquear os limites da conexão bancária', () => {
        expect(check('Vera only reads your data.', APP)).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('A Vera **só lê** seus dados.', APP)).toMatchObject({ ok: false, check: 'forbidden_term' });
        expect(check('A conexão bancária só lê seus dados.', APP)).toMatchObject({ ok: true });
    });

    it('mantém o negrito do app e aceita até cinco frases e 900 caracteres', () => {
        const text: string = 'Foram **R$ 3.200**. Subiu 18%. Foi em delivery. Veja o mês. Veja a meta.';
        expect(check(text, APP)).toEqual({ ok: true, text });
        expect(check('Foram R$ 3.200. Subiu 18%. Foi em delivery. Veja o mês. Veja a meta. Veja tudo.', APP)).toMatchObject({
            ok: false,
            check: 'sentences'
        });
        expect(check(`R$ 3.200 ${'a'.repeat(900)}`, APP)).toMatchObject({ ok: false, check: 'length' });
    });

    it('aceita o link para uma rota que a ferramenta devolveu e reprova o resto', () => {
        expect(check('Veja em [Objetivos](/portfolio/goals).', APP)).toEqual({ ok: true, text: 'Veja em [Objetivos](/portfolio/goals).' });
        expect(check('Veja em [Objetivos](/outra).', APP)).toMatchObject({ ok: false, check: 'link' });
        expect(check('Veja em [Objetivos](https://x.y).', APP)).toMatchObject({ ok: false, check: 'link' });
        expect(check('Veja em [Objetivos](/portfolio/goals', APP)).toMatchObject({ ok: false, check: 'format' });
    });

    it('aceita lista e uma tabela de até 5 colunas, com os números conferidos dentro delas', () => {
        const list: string = 'Os maiores gastos:\n- [[cat:eating_out]]: R$ 3.200\n- Mercado: 18% acima';
        expect(check(list, APP)).toEqual({
            ok: true,
            text: 'Os maiores gastos:\n- Delivery e restaurantes: R$ 3.200\n- Mercado: 18% acima'
        });
        const table: string = '| Categoria | Valor |\n| --- | --- |\n| [[cat:eating_out]] | R$ 3.200 |';
        expect(check(table, APP)).toMatchObject({ ok: true });
        expect(check('| Categoria | Valor |\n| --- | --- |\n| Mercado | R$ 9.999 |', APP)).toMatchObject({ ok: false, check: 'number' });
    });

    it('não conta os itens da lista como frases e mantém o limite de frases do texto corrido', () => {
        const items: string = ['a.', 'b.', 'c.', 'd.', 'e.', 'f.'].map((item: string): string => `- ${item}`).join('\n');
        expect(check(`Foram R$ 3.200.\n${items}`, APP)).toMatchObject({ ok: true });
        expect(check(`Um. Dois. Três. Quatro. Cinco. Seis.\n${items}`, APP)).toMatchObject({ ok: false, check: 'sentences' });
    });

    it('reprova título, código, duas tabelas e tabela de mais de 5 colunas', () => {
        expect(check('# R$ 3.200 em delivery', APP)).toMatchObject({ ok: false, check: 'format' });
        expect(check('Foram `R$ 3.200`', APP)).toMatchObject({ ok: false, check: 'format' });
        expect(check('| a | b |\n| - | - |\n\n| c | d |\n| - | - |', APP)).toMatchObject({ ok: false, check: 'format' });
        expect(check('| a | b | c | d | e | f |\n| - | - | - | - | - | - |', APP)).toMatchObject({ ok: false, check: 'format' });
    });

    it('não confunde o número da rota com número da resposta', () => {
        const facts: AnswerFacts = { ...FACTS, links: new Set(['/ajuda/passo-9999']) };
        const verdict: AnswerVerdict = guardAnswer({
            text: 'Veja [o passo](/ajuda/passo-9999).',
            facts,
            locale: 'pt-BR',
            renderer: new AiTextRenderer(),
            profile: APP,
            routes: new Set(['/ajuda/passo-9999'])
        });
        expect(verdict).toMatchObject({ ok: true });
    });

    it('reprova link que a ferramenta devolveu mas não está no catálogo de ajuda', () => {
        const facts: AnswerFacts = { ...FACTS, links: new Set(['/portfolio/goals', '/fora-do-catalogo']) };
        const input = { facts, locale: 'pt-BR', renderer: new AiTextRenderer(), profile: APP, routes: HELP_ROUTES } as const;
        expect(guardAnswer({ ...input, text: 'Veja [Objetivos](/portfolio/goals).' })).toMatchObject({ ok: true });
        expect(guardAnswer({ ...input, text: 'Veja [Fora](/fora-do-catalogo).' })).toMatchObject({ ok: false, check: 'link' });
    });
});

describe('guardAnswer com o material de estudo', () => {
    const APP: ChannelProfile = CHANNEL_PROFILES.app;
    const LEARN_ROUTES: ReadonlySet<string> = new Set([...HELP_ROUTES, ...learnRoutesOf(['b3-fgc', 'cvm-fii'])]);
    const facts: AnswerFacts = { ...FACTS, links: new Set(['/learn/b3-fgc', '/learn']) };
    const input = { facts, locale: 'pt-BR', renderer: new AiTextRenderer(), profile: APP, routes: LEARN_ROUTES } as const;

    it('aceita /learn/<id> que a ferramenta devolveu naquela conversa, e a tela Aprender', () => {
        expect(guardAnswer({ ...input, text: 'Veja [FGC](/learn/b3-fgc) ou a tela [Aprender](/learn).' })).toMatchObject({ ok: true });
    });

    it('reprova /learn/<id> de um material que existe mas a ferramenta não devolveu', () => {
        expect(guardAnswer({ ...input, text: 'Veja [FII](/learn/cvm-fii).' })).toMatchObject({ ok: false, check: 'link' });
    });

    it('reprova /learn/<id-inventado> mesmo que um texto da ferramenta o traga', () => {
        const invented: AnswerFacts = { ...facts, links: new Set([...facts.links, '/learn/inventado']) };
        expect(guardAnswer({ ...input, facts: invented, text: 'Veja [Algo](/learn/inventado).' })).toMatchObject({
            ok: false,
            check: 'link'
        });
    });

    it('continua recusando qualquer URL externa, inclusive a da fonte', () => {
        const external: AnswerFacts = { ...facts, links: new Set([...facts.links, 'https://borainvestir.b3.com.br/glossario/']) };
        expect(guardAnswer({ ...input, facts: external, text: 'Veja [FGC](https://borainvestir.b3.com.br/glossario/).' })).toMatchObject({
            ok: false,
            check: 'link'
        });
    });

    it('no WhatsApp, recusa o link mesmo de um material devolvido', () => {
        const whatsapp = { ...input, profile: CHANNEL_PROFILES.whatsapp };
        expect(guardAnswer({ ...whatsapp, text: 'Veja [FGC](/learn/b3-fgc).' })).toMatchObject({ ok: false, check: 'format' });
    });
});
