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

## Limitações conhecidas

- Os zumbis não têm pathfinding: vão em linha reta e desviam quando travam, então podem ficar presos
  atrás de construções.
- O lobby não oferece bots: eles não seguem os objetivos, e a extração espera todos os sobreviventes.
- Só existe uma missão, e não há progresso salvo entre partidas.
- Se o host sair, a partida acaba.
