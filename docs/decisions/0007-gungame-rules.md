# 0007. Regras do Gungame

- Data: 2026-12-15 (decidida pelo usuário, item M2 do `ROADMAP.md`)
- Situação: aceita

## Contexto

O M2 pedia um modo em que cada abate troca a arma do jogador pela próxima de uma lista. O
`ROADMAP.md` deixava em aberto a lista, os abates por nível, se morrer rebaixa e se o equipamento
é fixo.

## Decisão

Modo `gungame` (`ArenaModeRules`), cada um por si, 2 a 4 jogadores:

- **12 armas**, das mais fortes até a faca no fim (`GUNGAME_WEAPONS`): SCAR-H, AK-47, M4A1-S, MP5,
  Vector, SPAS-12, M870, MP220, DEagle 50, M1911, M9 e `bowie` (faca). O abate com a faca vence.
- **1 abate por arma.** Morrer não rebaixa. **Morrer para arma branca (melee) rebaixa 1 nível**,
  nunca abaixo do primeiro.
- **Colete, capacete e cura fixos e iguais** (`GUNGAME_GEAR`): capacete, colete e mochila nível 2,
  luneta 2x, 10 bandagens, 1 kit de saúde, 2 refrigerantes. O kit do lobby não vale.
- **Sem itens no chão** (`noLoot`): o morto não larga nada e ninguém pega nem larga itens, para
  nenhuma arma pular nível e ninguém ganhar cura extra.
- Renasce em 3 s com 2 s de proteção, sem gás, como o Deathmatch. A arma nova entra na hora do
  abate, carregada e com munição.
- Escolhas de bom senso: tempo máximo de 8 min (o do Deathmatch); ao acabar, vence o maior nível;
  empate no topo vai para o overtime do Deathmatch (só os empatados, último vivo vence, os níveis
  não mudam nele). Os punhos também contam como arma branca no rebaixamento.

## Consequências

- `ArenaRules` ganhou `levels`, `noLoot` e o argumento `level` no `loadout`; `ArenaRoundView` e
  `ArenaScoreboard` ganharam `levels`. Os outros modos não mudam.
- O jogo base ganhou dois ganchos genéricos, sem efeito fora da arena: `Game.onPlayerKilled` (chamado
  em `Player.kill`) e `Game.allowsLoot` (lido em `Player.kill`, `pickupLoot` e `dropItem`).
- Detalhes: seção "Gungame" do `ARENA.md`.
