import { NET_WORTH_HELP_ENTRIES } from './help-entries-net-worth';
import { PORTFOLIO_HELP_ENTRIES, UNIFIED_IMPORT_TEXTS } from './help-entries-portfolio';
import { PRODUCT_HELP_ENTRIES } from './help-entries-product';
import { SETTINGS_HELP_ENTRIES } from './help-entries-settings';
import { SPENDING_HELP_ENTRIES } from './help-entries-spending';
import { HelpEntry } from './help.types';

export const HELP_CATALOG: readonly HelpEntry[] = [
    ...NET_WORTH_HELP_ENTRIES,
    ...PORTFOLIO_HELP_ENTRIES,
    ...SPENDING_HELP_ENTRIES,
    ...SETTINGS_HELP_ENTRIES,
    ...PRODUCT_HELP_ENTRIES
];

const UNIFIED_TEXTS: Readonly<Record<string, HelpEntry['texts']>> = {
    'portfolio-import-operations': UNIFIED_IMPORT_TEXTS,
    summaries: {
        'pt-BR': {
            title: 'Resumos em texto',
            body: 'Em qualquer plano, a Vera escreve um parágrafo sobre o seu mês no Raio-X do mês, em Aprender. O resumo usa os créditos do mês e a mesma permissão de envio de dados que vale para perguntas e arquivos. Você pode revisar essa permissão em Dados e privacidade.'
        },
        en: {
            title: 'Text summaries',
            body: 'On every plan, Vera writes a paragraph about your month in the Monthly X-ray on Learn. The summary uses monthly credits and the same permission to send data as questions and files. You can review this permission in Data and privacy.'
        }
    },
    'send-permission': {
        'pt-BR': {
            title: 'Permissão de envio de dados',
            body: 'Com sua permissão, a Vera envia ao modelo de linguagem os dados necessários para responder perguntas, fazer resumos, ler arquivos e prints e transcrever áudios do WhatsApp. As imagens e as descrições dos lançamentos podem mostrar nomes de lojas e pessoas. Se você desligar a permissão, a Vera para de enviar esses dados, inclusive as perguntas de ajuda.',
            steps: ['Abra Dados e privacidade, em Configurações.', 'Desligue a permissão de envio.']
        },
        en: {
            title: 'Data sending permission',
            body: 'With your permission, Vera sends data to a language model to answer questions, write summaries, read files and screenshots, and transcribe WhatsApp audio. Images and transaction descriptions may show names of people and stores. Turning permission off stops these requests, including help questions.',
            steps: ['Open Data and privacy, in Settings.', 'Turn off the sending permission.']
        }
    },
    'ask-vera': {
        'pt-BR': {
            title: 'Perguntar à Vera',
            body: 'Você pode fazer perguntas em qualquer plano. Para responder, a Vera precisa de permissão para enviar a pergunta, trechos da conversa e dados relevantes ao modelo de linguagem. Isso vale também para perguntas sobre como usar a Vera. Cada resposta usa créditos do mês. A conversa fica guardada por 30 dias.'
        },
        en: {
            title: 'Ask Vera',
            body: 'You can ask questions on any plan. Vera needs permission to send your question, recent conversation and relevant data to the language model. This includes questions about using Vera. Replies use monthly credits. Conversations are kept for 30 days.'
        }
    },
    'settings-privacy': {
        'pt-BR': {
            title: 'Dados e privacidade',
            body: 'Reúne a permissão para enviar dados ao modelo de linguagem, a exportação e a exclusão da conta, e a lista de acessos do suporte. Toda vez que alguém da equipe abre os dados da conta, precisa dar um motivo, e cada abertura fica registrada.',
            steps: ['Abra Dados e privacidade, em Configurações.']
        },
        en: {
            title: 'Data and privacy',
            body: 'Gathers the permission to send data to the language model, the export and deletion of the account, and the list of support accesses. Every time someone from the team opens the account data, they must give a reason, and each access is recorded.',
            steps: ['Open Data and privacy, in Settings.']
        }
    }
};

export const UNIFIED_HELP_CATALOG: readonly HelpEntry[] = HELP_CATALOG.map((entry: HelpEntry): HelpEntry => {
    const texts: HelpEntry['texts'] | undefined = UNIFIED_TEXTS[entry.id];
    return texts === undefined ? entry : { ...entry, texts };
});

export const HELP_ROUTES: ReadonlySet<string> = new Set(
    HELP_CATALOG.flatMap((entry: HelpEntry): string[] => (entry.screen === undefined ? [] : [entry.screen.path]))
);
