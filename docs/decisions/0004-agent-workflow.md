# 0004. Fluxo de trabalho com agentes

- Data: 2026-12-15
- Situação: aceita

## Contexto

Duas pessoas trabalham no projeto, cada uma com vários agentes ao mesmo tempo. O projeto é pequeno e
ainda não tem servidor de produção (só servidor local e P2P). Os agentes de uma pessoa usam a mesma
conta do GitHub, e o GitHub não deixa quem abriu o PR aprová-lo. Uma barreira de aprovação só
atrapalharia ou forçaria bypass.

## Decisão

- `master` é a versão estável para jogar (não há produção hoje) e só recebe PR de `dev`; cada release
  ganha a tag `v0.N`.
- `dev` é a integração e só recebe PR.
- O único requisito para o merge, em `dev` e em `master`, é o **CI verde**. Não há aprovação obrigatória.
- Branch de trabalho: `<pessoa>/<tipo>/<item>`, apagada depois do merge.
- Um item = uma issue = um PR (`Closes #N`). Quem pega o item se atribui na issue antes.
- Quem abriu o PR faz o merge depois do CI verde (merge commit) e apaga a branch.
- Revisão por outro agente é opcional, recomendada para mudança grande, por comentário no PR. Nunca bloqueia.
- O remoto `upstream` é só leitura; o que vem dele entra em `dev` por PR.
- O CI roda em PR e em push para `dev` e `master`. O workflow de deploy de preview do upstream
  (`deploy.yml`, Cloudflare) foi removido.
- A licença GPL-3.0 continua; ver `NOTICE.md`.

## Consequências

- Dois agentes não pegam o mesmo item.
- Proteção de branch sugerida ao dono: só exigir PR e CI verde, e bloquear force push e exclusão, em
  `master` e `dev`, sem reviews obrigatórios.
- As proteções de branch e as Issues dependem do dono do repositório ligá-las no GitHub.
- Se o projeto ganhar produção ou mais gente, vale revisar esta decisão (nota nova que substitua esta).
- Detalhes: `AGENTS.md` e `CONTRIBUTING.md`.
