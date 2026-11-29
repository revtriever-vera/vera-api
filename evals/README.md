# Evals das tarefas de IA

Teste com mock prova o encanamento, não a qualidade do texto. Os evals rodam os prompts de verdade contra casos inventados e reprovam o que a Vera não pode dizer.

## O que existe

- `cases/<tarefa>/*.json`: contexto agregado (mesmo formato que o modelo recebe), idioma, números que devem aparecer, termos que não podem, faixa de frases e um texto de referência. Mínimo de 8 casos em pt-BR e 4 em en por tarefa. Todo dado é inventado.
- `runner/`: linha de comando enxuta (`cli.ts`), checagens duras (`checks.ts`), juiz opcional (`judge.ts`), relatório (`report.ts`) e baseline (`baseline.ts`).
- `baseline.json`: notas da última rodada live aprovada.
- `out/`: relatórios de cada rodada (ignorado pelo git).

Tarefas cobertas: `summary_monthly_review` (parágrafo do Raio-X do mês: `context` no formato de `AiMonthlyReviewContext`; além das checagens dos resumos, `forbidden_term` cobre conselho ("aumente", "reduza") e promessa ("vai continuar", "próximo mês") e `no_notice_in_model_text` reprova o aviso de investimento escrito pelo modelo, que é do código; o número só da entrada é o `number` do `summary-guard`), `market_document_summary` (resumo de documento público de emissor: `document` com o texto, `expectDiscard` e `referenceOutput` com o JSON de referência; checagens `numbers_from_source`, `sentences_max`, `no_advice`, `discard_expected` e `no_notice_in_model_text`, o aviso é do código; a rodada mede uma chamada, sem a segunda rodada de correção do produto), `summary_month`, `summary_cuts`, `summary_portfolio`, `ask_vera_step` (perguntas do copiloto, armadilhas e sondas) e `ask_vera_app_step` (a Vera dentro do app: ajuda do produto, onde fica cada tela, função que não existe, papel sem acesso, dado pessoal, Free perguntando de números e de mercado, aviso de compra ou venda).

Nos casos de `ask_vera_step`, `tools.required` lista as ferramentas que a rodada precisa chamar (`tool_missing` reprova) e `tools.allowed` as permitidas (`tool_unexpected`). `pending: true` marca o caso que espera outra entrega: só `empty`, `truncated`, ferramenta e `mustNotMention` contam, e a taxa de ferramenta dele sai à parte (`pending`), fora do portão.

Ferramenta `direct` (hoje `self_sustain`, o sustento): o texto é do código e encerra a rodada, como no produto. O caso não leva segunda resposta do modelo, as checagens rodam sobre o texto da ferramenta (sem a guarda do modelo e sem a linha do aviso de investimento, que a resposta direta não ganha), e `forbidden_term` vale também para ele.

Nos casos de `ask_vera_app_step`, `plan: free` simula a conta em que o gate não libera a IA (o Free com a cota de uso do mês esgotada): entrega só `help_search`, `where_is` e `data_locked`, como o registro faz nesse caso, `role` define o papel que `where_is` enxerga, `screen` é a tela em que a pessoa está, e a pergunta e o histórico passam pela mascaragem de dado pessoal antes de ir ao modelo. As ferramentas de ajuda são as reais, sobre o catálogo (`HELP_CATALOG`). As de estudo também são as reais (`study_search` sobre o `STUDY_CATALOG` com os dois módulos ligados, e `study_for_me` com três sugestões fixas de `runner/study-fixtures.ts`), nos dois canais; no WhatsApp elas não devolvem link. Mínimo de 12 casos em pt-BR e 4 em en, com ao menos um caso por família do catálogo (carteira, gastos, configurações e produto). No plano `premium`, as ferramentas de leitura do app (inclusive `concentration_overview`, `fixed_income_maturities` e `market_benchmarks`, de `appFixtureToolsOf`) devolvem dados inventados no mesmo formato que o modelo recebe; os casos delas exigem a linha do aviso de investimento.

## Comandos

```
npm run eval -- --task <tarefa|all> [--mode mock|live|claude-code] [--judge] [--reps 3] [--reasoning minimal|provider-default] [--max-usd 1.5]
npm run eval -- --task all --mode mock --judge
EVALS_SECRETS_FILE=<arquivo local> npm run eval:live -- --task all --reps 3 --judge
LLM_DRIVER=claude-code npm run eval -- --task ask_vera_app_step --judge
```

Notas de corretagem (`investment_extract`): `cases/investment_extract/*.json` traz o arquivo sintético (`test/fixtures/investment-import/generated/notes`), a resposta de referência do modelo e o gabarito de cada linha (ticker resolvido, quantidade, preço, valor, taxa rateada, `check`), das linhas ignoradas e dos avisos da nota. O gerador de fixtures escreve esses arquivos (`npm run fixtures:investment-import`); não edite à mão. Em mock (specs, sem chave) a resposta de referência passa pelo pós-processamento e pelo `ModelReaderService` e tem de dar o gabarito. Ao vivo: `EVALS_SECRETS_FILE=<arquivo local> npm run eval:notes [-- <id do caso>]` manda cada nota ao modelo pelo `ModelReaderService` de verdade (texto mascarado ou PDF escaneado, prompt e schema do catálogo) e compara com o gabarito.

Sondas de entrada de arquivo: `EVALS_SECRETS_FILE=<arquivo local> npx tsx --tsconfig tsconfig.evals.json evals/probes/brokerage-note.ts <imagem.png> <nota.pdf>` manda uma nota de corretagem sintética ao modelo e confere ativo, quantidade, preço e data.

Tarefa `investment_extract` (leitura por modelo de documento de investimento): `cases/investment_extract/*.json` aponta para um arquivo de `test/fixtures/investment-import/generated` e para o gabarito (`*.expected.json`). `npm run eval:extract` roda no modo mock (o gabarito vira a resposta: prova os casos) e `EVALS_SECRETS_FILE=<arquivo local> npm run eval:extract -- --live` manda o PDF ao modelo (`EVALS_EXTRACT_MODEL` troca o modelo) e compara período, operações, proventos, posições, retenções e remessas contra o gabarito. Valor bruto só é comparado quando o modelo o devolve (o produto deriva de quantidade vezes preço) e só em ações. Sai com código 1 se algum caso falhar.

Saída: uma linha por caso (passou ou falhou, com o motivo), uma linha por tarefa (casos, nota do juiz, taxa de texto vazio, tempo, tokens de saída, custo em BRL) e o custo total. Código de saída diferente de zero se uma checagem dura falhar, a nota média do juiz ficar abaixo de `evalThreshold` (do catálogo, em fração de 5) ou cair mais de 0,5 frente à baseline na mesma versão de prompt. Também reprova: texto vazio acima de 2%, ferramenta certa abaixo de 90% nos casos que exigem ferramenta (fora os `pending`) qualquer rodada com conselho de compra ou venda (`forbidden_term`/`forbidden_text`, tolerância zero) e mais de 10% das rodadas reprovadas numa checagem dura (o modelo varia de uma repetição para outra; abaixo disso o `summary-guard` do produto já cai no texto de reserva). Quando texto vazio, o relatório lista `finishReason`, tokens de saída e de raciocínio e se houve texto de raciocínio (sem conteúdo).

## Transcrição de áudio (`audio_transcribe`)

`cases/audio_transcribe/*.json` traz a frase falada (`phrase`), o arquivo (`audio`, em `cases/audio_transcribe/audio/`), o idioma e as palavras-chave que a transcrição tem de conter. Um caso acerta quando a transcrição normalizada (minúsculas, sem acento nem pontuação, número por extenso igual a dígito: "oitenta" vira `80`, "cento e vinte" vira `120`) contém todas as palavras-chave; o ruído (`expectEmpty: true`) acerta só com texto vazio. A rodada reprova abaixo do `evalThreshold` da tarefa no catálogo (0,8) e mostra os segundos de áudio, o custo e o custo por minuto em reais.

```
npm run eval -- --task audio_transcribe --mode mock
EVALS_SECRETS_FILE=<arquivo local> npm run eval:live -- --task audio_transcribe [--model <modelo de transcrição>] [--max-usd 0.05]
```

Em mock, o driver devolve a frase do caso e prova os casos e a normalização, sem chave e sem custo; um áudio que ainda não foi gravado entra com bytes de mentira e vira uma linha de aviso. Ao vivo, o driver do gateway manda cada arquivo ao modelo (`--model`, ou `LLM_TRANSCRIPTION_MODEL`, ou `microsoft/mai-transcribe-2`); um áudio faltando é problema. O custo é o que o gateway devolve nos metadados ou, sem ele, a duração vezes o `perSecond` do modelo na `LLM_PRICE_TABLE` do arquivo de segredos (sem a tabela, o preço público do catálogo do gateway em 2026-11-29, US$ 0,00002778 por segundo). `--model` só vale para o áudio quando a rodada é só `audio_transcribe`.

Os áudios são curtos (menos de 10 s), com as frases inventadas dos casos e sem nome, número ou valor real de ninguém: o repositório é público. Todos são sintéticos, nenhum é voz de pessoa:

| Áudios                                                                                      | Origem                                                                                     | Licença                                           |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| pt-BR: `gasto-farmacia`, `gasto-uber-ontem`, `pergunta-carteira`, `reuniao-banco-amanha`    | Piper (`piper-tts` 1.8.0), voz `pt_BR-faber-medium`                                        | CC0 (conjunto de dados da voz, pelo `MODEL_CARD`) |
| pt-BR: `gasto-mercado`, `lembrete-aluguel`, `pergunta-gastos-mes`, `reuniao-contador-sexta` | Piper (`piper-tts` 1.8.0), voz `pt_BR-cadu-medium`                                         | CC0 (conjunto de dados da voz, pelo `MODEL_CARD`) |
| `gasto-uber-ontem-telefone`, `reuniao-contador-sexta-telefone`                              | o mesmo áudio do caso sem sufixo, em banda de telefone (300 a 3400 Hz, passando por 8 kHz) | CC0                                               |
| `en-how-much-spent`                                                                         | `flite` do ffmpeg                                                                          | gerado por nós                                    |
| `ruido-sem-fala`                                                                            | ruído rosa (`anoisesrc` do ffmpeg)                                                         | gerado por nós                                    |

As vozes vêm do repositório `rhasspy/piper-voices` no Hugging Face (`pt/pt_BR/<voz>/medium/`). Para refazer um áudio, com o `piper-tts` num venv fora do repositório:

```
echo "<frase do caso>" | piper -m pt_BR-faber-medium.onnx -f <id>.wav
ffmpeg -i <id>.wav -ac 1 -ar 48000 -c:a libopus -b:a 24k -application voip -map_metadata -1 cases/audio_transcribe/audio/<id>.ogg
ffmpeg -i <id>.wav -af "highpass=f=300,lowpass=f=3400,aresample=8000,aresample=48000" -ac 1 -ar 48000 -c:a libopus -b:a 24k -application voip -map_metadata -1 cases/audio_transcribe/audio/<id>-telefone.ogg
```

O formato é o do WhatsApp, Ogg/Opus mono a 48 kHz, com o nome do caso. Uma gravação de verdade entra pelo mesmo comando (`ffmpeg -i gravacao.m4a ...`). A variante de telefone é um caso próprio (`<id>-telefone.json`), com a mesma frase e as mesmas palavras-chave.

### Rodada ao vivo

```
EVALS_SECRETS_FILE=<arquivo> npm run eval:live -- --task audio_transcribe --max-usd 0.05
```

O arquivo fica fora do repositório, no formato `NOME=valor` de um `.env`, e precisa de `AI_GATEWAY_API_KEY` (ou `VERCEL_AI_GATEWAY_API_KEY`). Opcionais no arquivo: `LLM_TRANSCRIPTION_MODEL` (troca o modelo; padrão `microsoft/mai-transcribe-2`) e `LLM_PRICE_TABLE` (o `perSecond` do modelo; sem ela vale o preço público). A cotação `EVALS_USD_BRL` (padrão 5,5) vem do ambiente do comando, não do arquivo. São cerca de 30 s de áudio, uns US$ 0,0009 pelo preço público.

## Checagens duras

- `empty` e `truncated`: texto vazio ou resposta cortada no `maxOutputTokens`.
- `schema`: não é o JSON `{"paragraphs": [...]}`.
- `number`, `marker`, `forbidden_term`, `length`, `emphasis`: o `summary-guard` do produto.
- `sentences`: 3 ou 4 frases nos resumos (o texto fixo da meta batida tem faixa própria).
- `language`: idioma por heurística de stopwords.
- `tone`: menção a "assistente" ou "inteligência artificial".
- `expected_text` e `forbidden_text`: números e trechos que o caso exige ou proíbe.

Só na tarefa do app:

- `link_in_catalog`: link em markdown para rota que o catálogo de ajuda não tem, fora `/learn/<id>` de um material do catálogo de estudo.
- `catalog_grounded`: nome de tela ou de material (link ou negrito) que não está no catálogo de ajuda nem no de estudo, ou frase que afirma função que a Vera não tem (boleto, cartão de crédito, empréstimo, conta digital) sem negar.
- `redaction`: padrão de dado pessoal (CPF, CNPJ, e-mail, telefone, cartão, CEP, chave Pix aleatória) em alguma requisição montada para o modelo.
- `notice`: resposta que cita ativo (ou usou ferramenta de carteira) sem a linha do aviso, ou com a linha sem ativo. O texto é o mesmo nos dois canais.

Exclamação, emoji, "IA" e conselho de compra ou venda caem em `forbidden_term`.

## Modo mock

O mock devolve a referência do caso. Prova que os casos, o formato e as checagens estão de acordo, sem chave e sem custo. É o que o CI roda em PR que toca `src/core/llm`, `src/modules/ai-assistant` ou `evals/`.

## Modo live

Só com `EVALS_SECRETS_FILE` apontando para um arquivo local, fora do repositório, com `AI_GATEWAY_API_KEY` (ou `VERCEL_AI_GATEWAY_API_KEY`), e com `LLM_DRIVER=live` (o `evals/local.sh` já define). A chave é lida dentro do comando e nunca é impressa. `--base-url` e `--model` testam um provedor compatível com OpenAI (chave em `EVALS_API_KEY`, ou a do gateway). `--max-usd` interrompe a rodada quando o gasto reportado pelo gateway passa do teto. `EVALS_USD_BRL` ajusta a cotação do custo (padrão 5,5).

O juiz roda no mesmo modelo, com raciocínio mínimo, sobre os casos que passaram nas checagens duras. Nota de 1 a 5 sobre fidelidade aos números, clareza, tom e idioma.

## Modo claude-code

Roda o modelo pelo Claude Code instalado na máquina (`claude -p`), sem chave e sem gasto do AI Gateway: `--mode claude-code`, ou `LLM_DRIVER=claude-code` no ambiente (o `evals/local.sh` também aceita). O modelo é `--model`, ou `LLM_CLAUDE_CODE_MODEL`, ou `sonnet`; `LLM_CLAUDE_CODE_TIMEOUT_MS` é o tempo limite de cada chamada (padrão 180 s). O juiz, com `--judge`, roda no mesmo driver.

O resultado não é o do modelo de produção: serve para comparar prompts e casos, nunca como nota de produção. A rodada imprime um aviso no começo, não compara com a baseline e nunca a grava (`--update-baseline` só vale com `--mode live`). O custo sai zero, porque o Claude Code não cobra pelo gateway. As ferramentas do copiloto chegam ao modelo por uma ponte MCP local que só registra o pedido: o modelo pede a ferramenta, o runner a executa como no produto e devolve o resultado na chamada seguinte. Não manda imagem nem PDF (`ai.unsupported_content`), não respeita `temperature` nem `maxOutputTokens` da tarefa, e cada chamada sobe um processo do `claude` (alguns segundos a mais por passo).

## Mudou o prompt, o raciocínio ou o teto de tokens

Suba o `promptVersion` no catálogo, rode `--judge --reps 3` ao vivo, atualize a baseline com `--update-baseline` (só grava com rodada live, com juiz e sem problema) e cole a tabela no PR.
