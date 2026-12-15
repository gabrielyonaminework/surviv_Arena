# 0004. Fluxo de trabalho com agentes

- Data: 2026-12-15
- Situação: aceita

## Contexto

Duas pessoas trabalham no projeto, cada uma com vários agentes ao mesmo tempo. Os agentes de uma
pessoa usam a mesma conta do GitHub, e o GitHub não deixa a conta que abriu o PR aprová-lo.

## Decisão

- `master` é a produção e só recebe PR de `dev`; cada release ganha a tag `v0.N`.
- `dev` é a integração e só recebe PR com CI verde e revisão.
- Branch de trabalho: `<pessoa>/<tipo>/<item>`, apagada depois do merge.
- Um item = uma issue = um PR (`Closes #N`). Quem pega o item se atribui na issue antes.
- Outro agente (não o autor) revisa. A aprovação é o status de commit `agent-review` no head do PR
  mais um comentário de revisão. Se existir uma conta ou App de bot, pode virar review normal.
- O remoto `upstream` é só leitura; o que vem dele entra em `dev` por PR.
- O CI roda em PR e em push para `dev` e `master`. O workflow de deploy de preview do upstream
  (`deploy.yml`, Cloudflare) foi removido.
- A licença GPL-3.0 continua; ver `NOTICE.md`.

## Consequências

- Dois agentes não pegam o mesmo item, e o autor nunca aprova o próprio trabalho.
- As proteções de branch e as Issues dependem do dono do repositório ligá-las no GitHub.
- Detalhes: `AGENTS.md` e `CONTRIBUTING.md`.
