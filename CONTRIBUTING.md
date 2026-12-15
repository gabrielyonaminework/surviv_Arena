# Como contribuir

Vale para pessoas e agentes. O resumo para agentes está em `AGENTS.md`.

## Branches

| Branch | Para que serve | Recebe |
|---|---|---|
| `master` | Produção (o que os amigos jogam). Cada release ganha a tag `v0.N`. | Só PR vindo de `dev`. |
| `dev` | Integração. | Só PR com CI verde e revisão de agente. |
| `<pessoa>/<tipo>/<item>` | Trabalho de um item. Apagada depois do merge. | Commits do autor. |

Nome da branch de trabalho: pessoa (`joao`, `gabriel`), tipo (um de `COMMIT_FORMAT.md`: `feat`, `fix`,
`docs`, `chore`...) e item. Exemplos: `joao/feat/m2-gungame`, `gabriel/fix/ready-lost`.

## Do item ao merge

1. Cada item do roadmap é uma **issue**. Atribua a issue a você antes de começar. Se já tem
   responsável, escolha outro item.
2. `git fetch origin` e crie a branch (de preferência num worktree) a partir de `origin/dev`.
3. Faça commits pequenos no formato de `COMMIT_FORMAT.md` e rode a verificação do `AGENTS.md`.
4. `git push origin <sua-branch>` e abra um PR para `dev` com o template, com `Closes #N`.
5. Espere o CI ficar verde e **outro agente** revisar (abaixo).
6. Merge em `dev` (squash ou merge, como o dono preferir) e apague a branch.
7. Release: PR de `dev` para `master`, depois a tag `v0.N`.

Um item = uma issue = um PR.

## Revisão por outro agente

O autor não aprova o próprio PR. Como os agentes de uma pessoa usam a mesma conta do GitHub, e o
GitHub não deixa a conta que abriu o PR aprová-lo, a aprovação é um **status de commit** chamado
`agent-review`, no commit mais novo (head) do PR, mais um comentário com a revisão.

O que o revisor checa:

- O PR faz o que a issue pede e cumpre o "critério de pronto".
- Não decide sozinho nada marcado "Em aberto" no `ROADMAP.md`.
- Roda a verificação do `AGENTS.md` (ou vê o CI verde) e, para rede ou interface, vê a evidência do teste de ponta a ponta.
- Sem segredos, sem arquivos gerados, sem mudança fora do escopo, sem mudança no `LICENSE`.
- Docs atualizados: `ROADMAP.md`, `ARENA.md` e `docs/decisions/` quando valer.
- Commits no formato certo e sem force push.

Para aprovar (troque `<n>` pelo número do PR):

```sh
SHA=$(gh pr view <n> --repo gabrielyonaminework/surviv_Arena --json headRefOid -q .headRefOid)
gh api repos/gabrielyonaminework/surviv_Arena/statuses/$SHA \
  -f state=success -f context=agent-review \
  -f description="Revisado por <agente/modelo>: ok"
gh pr comment <n> --repo gabrielyonaminework/surviv_Arena --body "Revisão: <o que foi checado e o resultado>"
```

No PowerShell: `$sha = gh pr view <n> --repo gabrielyonaminework/surviv_Arena --json headRefOid -q .headRefOid`
e use `$sha` na URL. A forma geral é
`gh api repos/{owner}/{repo}/statuses/{sha} -f state=success -f context=agent-review -f description=...`.

Para pedir mudanças, use `-f state=failure` e explique no comentário. O status vale para **um commit**:
se o autor enviar commits novos, o status some do novo head e o revisor precisa revisar de novo.

O dono pode marcar `agent-review` como check obrigatório na proteção do `dev`. Se um dia existir uma
conta ou GitHub App de bot, a revisão pode virar um review normal (Approve) e este status deixa de ser necessário.

## Sincronizar com o survev original

O remoto `upstream` (`survev/survev`) é **só leitura**: `git fetch upstream`. Nunca faça push, PR ou
issue lá. Para trazer mudanças, crie uma branch `<pessoa>/chore/upstream-sync` a partir de `origin/dev`,
faça o merge de `upstream/master` nela e abra PR para `dev`.

## Licença

O projeto é GPL-3.0. Veja `NOTICE.md`.
