# AGENTS.md

Guia para qualquer agente de IA (e para pessoas) que trabalhe neste repositório.

## O que é o projeto

surviv_Arena é um fork do [survev](https://github.com/survev/survev) (GPL-3.0) com uma **arena P2P**:
partidas curtas em mapas pequenos, hospedadas no navegador de quem cria a sala e ligadas por WebRTC,
mais modos novos (Deathmatch, gungame, augments, bots, campanhas). O plano está em `ROADMAP.md` e o
desenho da arena em `ARENA.md`. Duas pessoas (`joaoevalente97` e `gabrielyonaminework`) trabalham aqui,
cada uma com vários agentes ao mesmo tempo.

## Mapa das pastas

| Pasta | O que tem |
|---|---|
| `client/` | Cliente (Vite + PixiJS). A arena fica em `client/src/arena/` (regras em `arenaRules.ts`, anfitrião em `host/`). |
| `server/` | API e servidor de jogo. A classe `Game` roda também no navegador do anfitrião. `server/src/arenaSignal.ts` é a sinalização WebRTC. |
| `shared/` | Código, definições e protocolo de rede usados pelo cliente e pelo servidor. |
| `tests/` | Testes (vitest). |
| `bot/` | Bot do Discord do survev. Não é IA de jogo. |
| `docs/decisions/` | Decisões já tomadas, uma nota por decisão. |
| `scripts/` | Scripts de apoio (por exemplo, criar as issues do roadmap). |
| `.github/` | CI, templates de PR e issue, `CODEOWNERS`. |

## Rodar em desenvolvimento

```sh
pnpm install
pnpm dev:api      # API + sinalização da arena
pnpm dev:client   # cliente
```

- As portas locais e o banco ficam em `survev-config.hjson` na raiz. O arquivo **fica fora do git**
  (está no `.gitignore`). Padrões: cliente `vite.port` 3000, API `apiServer.port` 8000, jogo
  `gameServer.port` 8001. Se outra cópia do projeto já usa essas portas, mude as suas.
- Sem banco de dados, ponha `{ database: { enabled: false } }` em `survev-config.hjson`.
- A arena não precisa do servidor de jogo (`pnpm dev:game`).
- Para testar sozinho, abra duas abas: uma cria a sala e a outra entra com o código.
- Veja também `README.md`, `ARENA.md` e `HOSTING.md`.

## Verificação (rode antes de abrir o PR)

```sh
pnpm exec dprint fmt
pnpm exec oxlint
pnpm -C client typecheck
pnpm -C server exec tsc --noEmit
pnpm -C tests test --run
```

No Windows PowerShell, use `pnpm.cmd` no lugar de `pnpm`.

Para mudança de **rede ou de interface**, o typecheck não basta: faça um teste de ponta a ponta com
`playwright-core` e Edge ou Chromium em modo headless (duas páginas: uma cria a sala, a outra entra;
confira o que a tela mostra). Escreva no PR o que você rodou e o que não conseguiu rodar.

## Fluxo de trabalho

Detalhes em `CONTRIBUTING.md`. Resumo:

- `master` é a versão estável para jogar. Hoje não há servidor de produção (só servidor local e P2P). Só
  recebe PR vindo de `dev`. Cada release ganha a tag `v0.N`. O merge do PR de release `dev` -> `master`
  apaga a `dev` se "Automatically delete head branches" estiver ligada sem proteção: a `dev` deve ter o
  ruleset "Restrict deletions". Se sumir, recrie com `git push origin origin/master:refs/heads/dev`.
- `dev` é a integração. Só recebe PR. O único requisito para o merge, em `dev` e em `master`, é o **CI
  verde**. Não precisa de aprovação.
- Branch de trabalho: `<pessoa>/<tipo>/<item>`, por exemplo `joao/feat/m2-gungame` ou
  `gabriel/fix/ready-lost`. O tipo é um dos de `COMMIT_FORMAT.md`. Apague a branch depois do merge.
- Um item = uma issue = um PR (`Closes #N`). Antes de começar, atribua a issue a você. Se já tem
  responsável, pegue outro item.
- Quadro do trabalho: [surviv_Arena Roadmap](https://github.com/users/joaoevalente97/projects/2)
  (GitHub Projects). Colunas `A fazer` -> `Em andamento` -> `Em PR` -> `Feito`; campos `Tipo` e
  `Branch`. Ao pegar um item, mova o cartão para `Em andamento` e preencha `Branch`; ao abrir o PR,
  `Em PR`; depois do merge, `Feito`. As Issues estão ligadas: cada item aberto do `ROADMAP.md` é uma
  issue (o número fica ao lado do título no roadmap) e o cartão do quadro é essa issue. A issue e o quadro
  dizem quem está fazendo o quê. Item novo: abra a issue pelo template "Item do roadmap" e ponha o número no
  `ROADMAP.md`. Com `gh`:
  `gh project item-list 2 --owner joaoevalente97` (o token precisa do escopo `project`).
- Parta sempre de `origin/dev` e use um `git worktree` por item, para não misturar o trabalho de agentes.
- Depois do CI verde, quem abriu o PR faz o merge (merge commit) e apaga a branch. Revisão por outro
  agente é opcional (recomendada para mudança grande), por comentário no PR. Veja `CONTRIBUTING.md`.
- Sincronizar com o survev original: o remoto `upstream` é só leitura (`git fetch upstream`). O que
  vier de lá entra em `dev` por PR, como qualquer outra mudança.

## Commits

Formato de `COMMIT_FORMAT.md`: `<tipo> (<escopo>): <assunto>`, em inglês, no imperativo, minúsculas,
sem ponto final, até 100 caracteres por linha. Exemplo: `fix (arena): keep ready click until the channel opens`.
Commits pequenos, um assunto por commit. Tipos: chore, deploy, docs, enhance, feat, fix, perf,
refactor, style.

## Regras

- Nunca faça push direto em `master` nem em `dev`. Só em sua branch de trabalho, e abra PR.
- Nunca use force push.
- Nada de segredos no código, nos commits, nos logs ou nos PRs (tokens, senhas, `survev-config.hjson`, `.env`).
- Nunca aja no upstream `survev/survev`: nada de PR, issue, comentário ou push lá.
- Não mude o `LICENSE`. Mantenha os avisos de copyright dos arquivos (veja `NOTICE.md`).
- Itens do `ROADMAP.md` marcados **"Em aberto"** são decisões de produto das pessoas. O agente
  pergunta (na issue ou no PR) e não escolhe sozinho.
- Não faça ações de administração do repositório (proteção de branch, Issues, configurações).
- Mantenha a mudança pequena e no escopo do item. Sem refatoração que ninguém pediu.

## Decisões

Cada decisão tomada vira uma nota em `docs/decisions/` (formato em `docs/decisions/README.md`).
Ao decidir algo que muda como o projeto funciona, escreva a nota no mesmo PR e atualize o item no
`ROADMAP.md` (decisão no item; `[x]` em "Feito" com o commit).
