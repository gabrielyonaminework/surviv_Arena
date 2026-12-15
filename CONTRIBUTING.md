# Como contribuir

Vale para pessoas e agentes. O resumo para agentes está em `AGENTS.md`.

## Branches

| Branch | Para que serve | Recebe |
|---|---|---|
| `master` | Versão estável para jogar. Hoje não há servidor de produção (só servidor local e P2P). Cada release ganha a tag `v0.N`. | Só PR vindo de `dev`. |
| `dev` | Integração. | Só PR. |
| `<pessoa>/<tipo>/<item>` | Trabalho de um item. Apagada depois do merge. | Commits do autor. |

O único requisito para o merge em `dev` e em `master` é o **CI verde**. Não há aprovação obrigatória:
o projeto é pequeno e uma barreira de aprovação só atrapalharia.

Nome da branch de trabalho: pessoa (`joao`, `gabriel`), tipo (um de `COMMIT_FORMAT.md`: `feat`, `fix`,
`docs`, `chore`...) e item. Exemplos: `joao/feat/m2-gungame`, `gabriel/fix/ready-lost`.

## Do item ao merge

1. Cada item do roadmap é uma **issue**. Atribua a issue a você antes de começar. Se já tem
   responsável, escolha outro item.
2. `git fetch origin` e crie a branch (de preferência num worktree) a partir de `origin/dev`.
3. Faça commits pequenos no formato de `COMMIT_FORMAT.md` e rode a verificação do `AGENTS.md`.
4. `git push origin <sua-branch>` e abra um PR para `dev` com o template, com `Closes #N`.
5. Espere o CI ficar verde.
6. Quem abriu o PR faz o merge em `dev` (merge commit) e apaga a branch.
7. Release: PR de `dev` para `master` (também só com CI verde), depois a tag `v0.N`. Atenção: se a opção
   "Automatically delete head branches" do repositório estiver ligada, o merge desse PR apaga a `dev`
   (aconteceu no PR #16). A `dev` deve ter proteção contra exclusão (ruleset "Restrict deletions"). Se
   ela sumir, recrie: `git push origin origin/master:refs/heads/dev`.

Um item = uma issue = um PR.

## Revisão por outro agente (opcional)

Não bloqueia o merge. É recomendada para mudança grande (rede, regras de modo, `Player` do servidor).
O revisor é outro agente, não o autor, e escreve o resultado num comentário no PR:

```sh
gh pr comment <n> --repo gabrielyonaminework/surviv_Arena --body "Revisão: <o que foi checado e o resultado>"
```

O que vale checar: o PR cumpre o "critério de pronto" da issue; não decide nada marcado "Em aberto" no
`ROADMAP.md`; o CI está verde; sem segredos, sem arquivos gerados, sem mudança fora do escopo e sem
mudança no `LICENSE`; docs atualizados (`ROADMAP.md`, `ARENA.md`, `docs/decisions/`).

## Proteção de branch (ação do dono)

Sugerido em `master` e `dev`: exigir PR e CI verde, e bloquear force push e exclusão. Sem reviews obrigatórios.

## Sincronizar com o survev original

O remoto `upstream` (`survev/survev`) é **só leitura**: `git fetch upstream`. Nunca faça push, PR ou
issue lá. Para trazer mudanças, crie uma branch `<pessoa>/chore/upstream-sync` a partir de `origin/dev`,
faça o merge de `upstream/master` nela e abra PR para `dev`.

## Licença

O projeto é GPL-3.0. Veja `NOTICE.md`.
