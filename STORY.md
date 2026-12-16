# Modo História (co-op, até 4 jogadores)

Missões cooperativas contra zumbis. Usa o mesmo lobby e a mesma conexão peer to peer do
[modo Arena](ARENA.md): quem cria a sala roda a partida no navegador.

## Como jogar

1. No menu principal, clique em **Arena · Story (co-op)** e escolha o modo **Story (co-op)**.
2. Crie a sala e compartilhe o código. De 1 a 4 jogadores; todos precisam estar prontos.

## Missão 1: Supply Run

1. **Reach the market**: siga a rua para leste até o mercado (seta amarela no mapa).
2. **Grab the supplies**: quebre as 4 caixas amarelas. Cada uma solta cura e munição e atrai zumbis.
3. **Get to the extraction point**: a horda chega. Todos os jogadores de pé precisam ficar 6 s
   dentro do pátio com borda amarela.

Com mais de um jogador, quem cai pode ser reanimado. A missão falha quando todos morrem. O número
de zumbis acompanha o tamanho do grupo.

## Código

- `client/src/arena/host/storyGame.ts`: layout da missão, zumbis, hordas e objetivos. As constantes de
  dificuldade ficam no topo do arquivo.
- `client/src/arena/arenaRules.ts` (`storyRules`): as regras do modo no lobby (sem gás, sem renascimento,
  sem bots, uma rodada). Quem decide o fim da missão é o `StoryGame`.
- `shared/defs/maps/storyDefs.ts`: o mapa (só a ilha; a cidade é montada pelo `StoryGame`).
- `tests/src/story.test.ts`: testes da missão.

## Relação com o M5 (`docs/design/m5-campaigns.md`)

O modo do Gabriel é uma primeira fatia jogável do M5, feita por outro caminho: tudo dentro de um
`StoryGame`, com a missão escrita no código. O desenho do M5 pede dados (`CampaignDef`), o gerador
de mapa (`mapGen.layout`) e os bots do F3. O quadro abaixo diz o que já está coberto.

| Peça do M5 | No modo história | Falta |
|---|---|---|
| Modo no lobby (D14 a), 1 a 4 jogadores (D3 b) | Feito: modo `story`, 1 a 4 | nada |
| Uma partida = uma rodada, sem gás | Feito: `roundsToWin: 1`, `gas: false` | nada |
| Objetivo `reach` e `hold` com marca no minimapa | Feito, escritos no código: ir ao mercado, ficar 6 s no pátio, `MapIndicator` `story_objective` | objetivos como dados (`ObjectiveDef`), `defend` e `activate` |
| Vitória e derrota | Feito: vitória ao extrair, derrota quando todos morrem | retentativas |
| Inimigos corpo a corpo, comum e rápido (D1) | Feito, com IA própria: zumbi comum e corredor, hordas por objetivo, teto de 60 | tanque e especiais; usar os bots do F3 |
| Escala por número de jogadores | Parcial: número de zumbis e tamanho das hordas | tabela por jogador, teto pelo tick medido |
| Diretor de hordas | Mínimo: horda a cada passo da missão e um fio contínuo na extração | ritmo (calma, tensão, pico), nascer fora da visão, intensidade |
| Mapa linear (D4 b) | Não: mapa quadrado 272 x 272, cidade montada em código (`_buildMission`) | faixa larga e baixa e `mapGen.layout` do F4 |
| Checkpoints e volta de quem morre (D7) | Não | `respawn` por checkpoint, sala segura |
| Kit inicial fixo e loot por trecho (D6) | Não: vale o kit do lobby; as caixas de suprimento soltam cura e munição | kit fixo e loot por trecho |
| Evento final (D13 a) | Parcial: extração com horda e 6 s no pátio | defender 90 s, tanque |
| Medidas de tick e banda com hordas | Não medido | medir 1, 5 e 20 zumbis |

O `mapGen.layout` do F4 já existe: o `_buildMission` pode virar a primeira lista de posições do mapa.
Os zumbis só passam a usar o `BotManager` do F3 depois que o `Player` ganhar vida máxima e
multiplicadores de velocidade e dano por bot (veja `docs/decisions/0009-bots.md`): hoje o bot nasce
como um `Player` comum, sem velocidade menor nem vida própria, e o `BotBrain` foge, se cura e atira,
o que um zumbi não faz. Decisões do encaixe nas `ArenaRules`: `docs/decisions/0011-story-mode.md`.

## Limitações conhecidas

- Os zumbis não têm pathfinding: vão em linha reta e desviam quando travam, então podem ficar presos
  atrás de construções.
- O lobby não oferece bots: eles não seguem os objetivos, e a extração espera todos os sobreviventes.
- Só existe uma missão, e não há progresso salvo entre partidas.
- Se o host sair, a partida acaba.
- Com a opção **Augments** da sala (M3b, veja `ARENA.md`), cada sobrevivente escolhe 1 de 3 augments no
  começo da missão e em cada passo (o mercado e as caixas); os colegas veem as escolhas uns dos outros e
  os efeitos de dano valem contra os zumbis. Os passos da missão são os checkpoints até o M5 ter salas seguras.
