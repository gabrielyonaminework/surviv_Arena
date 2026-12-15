# 0002. Regras do Deathmatch e do Team Deathmatch

- Data: 2026-12-15 (registrada; decidida no item M1 do `ROADMAP.md`)
- Situação: aceita

## Contexto

O primeiro modo com renascimento precisava de regras de vitória, tempo e proteção.

## Decisão

- **Deathmatch** (todos contra todos) e **Team Deathmatch** (em times) são dois modos separados no lobby.
- Vence quem chegar a **15 abates**. O tempo máximo é de **8 minutos**. No Team Deathmatch os abates
  do time somam.
- Renasce **3 s** depois de morrer.
- **2 s sem levar dano** ao nascer.
- **Sem gás**.
- Empate no tempo encerrava a partida como empate (partida de uma rodada só). Substituída pela
  [0005](0005-deathmatch-overtime.md): o empate no tempo vai para overtime.

## Consequências

- `ArenaRules` ganhou `killsToWin`, `timeLimit` e `spawnProtection`.
- Abate no próprio time e suicídio não contam.
- Detalhes e limites conhecidos: seção "Deathmatch e Team Deathmatch" do `ARENA.md`.
  Commits: 6e3c6931, 8d819e64 e f5432a18.
