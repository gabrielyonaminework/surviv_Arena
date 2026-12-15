# 0005. Overtime no Deathmatch e no Team Deathmatch

- Data: 2026-12-15 (decidida pelo usuário, item M1 do `ROADMAP.md`)
- Situação: aceita. Substitui a regra de empate no tempo da [0002](0002-deathmatch-rules.md).

## Contexto

Quando os 8 minutos acabavam com empate no topo, a partida terminava como empate. Isso é um final
fraco para uma partida de 8 minutos.

## Decisão

Empate no topo quando o tempo acaba entra em **overtime**:

- Ficam só os empatados (no Deathmatch os jogadores, no Team Deathmatch os times, com todos os
  jogadores). Os outros viram espectadores da partida e não veem a tela de fim de jogo.
- Ninguém renasce. Os empatados que esperavam para renascer voltam uma última vez no início do
  overtime, e todos os empatados começam vivos, com vida cheia e o kit.
- O gás começa a fechar e leva cerca de 60 s para fechar tudo (`DEATHMATCH_OVERTIME_GAS`).
- O último vivo (ou o último time vivo) vence. Os abates do overtime continuam no placar, mas não
  decidem. Se todos morrerem juntos, é empate.
- O HUD mostra "OVERTIME" no lugar do tempo restante.

## Consequências

- `ArenaRules` ganhou `overtime` (os estágios do gás) e `victory` pode responder
  `{ overtime: times }`. Os modos clássicos não mudam: sem `overtime` na regra, o empate no topo
  continua sendo empate.
- `Gas.startWith(stages)` troca os estágios do mapa e começa a fechar o gás.
- Quem sai do overtime morre sem abate para ninguém e segue um jogador vivo pelo mecanismo de
  espectador do jogo base.
- Detalhes: seção "Overtime" do `ARENA.md`. Commit 78af7522.
