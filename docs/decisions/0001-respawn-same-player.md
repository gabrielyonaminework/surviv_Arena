# 0001. Renascer no mesmo `Player`

- Data: 2026-12-15 (registrada; decidida no item F1 do `ROADMAP.md`)
- Situação: aceita

## Contexto

Os modos novos (Deathmatch, gungame, campanhas, arena PvE) precisam que quem morre volte a jogar na
mesma partida. O servidor só sabia terminar o jogo de quem morre.

## Decisão

- O jogador renasce **no mesmo objeto `Player`**, sem reconectar. Vida, inventário, efeitos e posição
  são zerados.
- Quem está caído (knocked) pode ser levantado como hoje. Só renasce depois de morrer de fato.
- Os itens do morto caem no chão.
- Aceitamos mexer no `Player` do servidor, que é compartilhado com o modo normal, porque o modo
  normal não será usado.

## Consequências

- O cliente não mostra a tela de fim de jogo para quem vai renascer.
- Quem espera renascer não conta como vivo nas regras de vitória.
- Detalhes de funcionamento: seção "Renascimento" do `ARENA.md`. Commits: 9e74974e e 427e49ea.
