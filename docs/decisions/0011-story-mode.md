# 0011. Modo história do Gabriel dentro das `ArenaRules`

- Data: 2026-12-15 (integração da branch `feat/story-mode`, PR #15, primeira fatia jogável do M5 do `ROADMAP.md`)
- Situação: aceita

## Contexto

O Gabriel fez o modo história (`feat/story-mode`, 2 commits sobre o `689e45dd`): missão co-op contra
zumbis com um `StoryGame extends ArenaGame`. Ele nasceu antes das `ArenaRules`, do renascimento, dos
bots e dos mapas por modo. A integração na `dev` foi feita por ele (`gabriel/feat/story-mode`, PR #15);
esta nota registra as escolhas dela e o que ficou para depois.

## Decisão

- **O modo é um `ArenaRules` como os outros** (`storyRules`, entrada `story` em `ArenaModeRules`):
  `maps: ["story"]`, 1 time de até 4, sem gás, sem renascimento, `roundsToWin: 1`, `noBots: true`. O
  lobby, a sessão, a contagem e o fim da partida usam o caminho dos outros modos. O mapa `story` está
  em `ArenaMaps` (nome "Supply Run", sem pontos de nascimento: o `StoryGame` posiciona os jogadores).
- **`StoryGame` continua como classe própria**, porque a missão (cidade, zumbis, objetivos) não cabe em
  dados. O `hostWorker` escolhe a classe com `isStoryMode(mode)`. O `StoryGame` decide a vitória e a
  derrota; o `victory` da regra nunca é chamado.
- **Os zumbis mantêm a IA própria.** Usar o `BotManager` pede vida máxima e multiplicadores de
  velocidade e dano por bot no `Player` compartilhado (a nota 0009 já os deixa para o M4 e o M5) e
  uma medida de tick com mais de 20 bots. Fica como próximo passo (`STORY.md`).
- **Sem bots aliados** (`noBots`): eles não seguem os objetivos e a extração espera todos os
  sobreviventes. O lobby não oferece o botão e a sessão recusa.
- **Espectador não segue zumbi** (`Game.canSpectate`, `ArenaGame.canSpectate`).
- **A correção da praia fica** (`shoreInset` 12 e `grassInset` 12 no `arena` e no `story`): a grama
  começa a 24 da borda como antes, só a água perde 6 e a areia ganha 6. O teste "The grass stays
  inside the beach on the generated maps too" confere 200 sementes no `arena` (os dois tamanhos) e no
  `story`.
- A arte nova (caixa de suprimentos, roupa e marcador do zumbi) é do projeto ou do survev; não muda
  `client/public/attribution.txt`.

## Consequências

- `ArenaMode` ganhou `story` e `ArenaRules` ganhou `noBots`.
- O quadro do que a missão cobre do M5 e o que falta está em `STORY.md`. O M5 **não** está feito.
