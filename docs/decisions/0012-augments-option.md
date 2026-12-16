# 0012. Augments como opção da sala, em qualquer modo

- Data: 2026-12-15 (decidida pelo usuário, item M3b do `ROADMAP.md`)
- Situação: aceita. Substitui em parte a `0008-augments.md` (os modos `aug1v1` e `aug2v2`; o catálogo, os
  efeitos e o segredo da 0008 continuam valendo)

## Contexto

Os augments só existiam em dois modos próprios, `aug1v1` e `aug2v2`, e só no intervalo entre as rodadas.
O usuário quis que sejam uma opção da sala em qualquer modo, com regras de quando e quantos por modo, um
catálogo que se adapta ao modo e um perfil de caos. O desenho está em `docs/design/augments-modes.md`.

## Decisão

- **Opção da sala:** `ArenaLobbyState.augments` é `off` (padrão), `normal` ou `chaos`. Só o anfitrião
  muda, no lobby; todos veem. O conteúdo das escolhas continua secreto (0008). Modo que não aceita
  augments (`ArenaRules.augmentModes` ausente) não mostra a opção e ignora o valor.
- **Seletor:** uma caixa "Augments" junto da seleção de modo, de três estados. 1º clique: ligado
  (Normal). 2º clique: vermelho, com a palavra **CAOS**. 3º clique: desligado. É um botão com
  `role="checkbox"` e `aria-checked` `true`/`mixed`/`false`, usável com o teclado; o estado tem texto,
  não só cor. Convidados veem o estado e não o mudam.
- **Sem modos próprios:** `aug1v1` e `aug2v2` foram removidos de vez (tipos, lobby, rótulos e testes), sem
  apelidos escondidos. O equivalente é o 1v1 e o 2v2 com a opção ligada (que agora também aceitam o
  Pátio Quadrado, e o 3v3 e o 1v1v1 ganham a opção).
- **Regras por modo:** `getArenaRules(modo, opção)` devolve as regras do modo e, com a opção ligada,
  `augments` (gatilhos, tempo para escolher, perfil) e um `loadout` que dá o kit do modo e depois os
  augments. Sem a opção, as regras são as de sempre.
- **Aprovados do desenho:** o modelo, os gatilhos, a tabela por modo com os valores iniciais (a afinar no
  playtest) e as recomendações D3 a D11 e D13. D12: no Caos entram já os 7 augments baratos (C1 a C7);
  Wildfire, Phoenix e Dash ficam para depois. Entrega em 4 PRs: a opção e o seletor (este), os gatilhos
  de começo, abates e mortes no Deathmatch, Team Deathmatch e Gungame, a história com checkpoints e os
  efeitos contra zumbis, e o Caos.
- **Não decidido:** D14 (Quick Respawn e Helping Hand). O Gun Training, que o D5 pede no Gungame, entra.

## Consequências

- Um modo novo aceita augments declarando `augmentModes`; nada mais muda no lobby.
- Quem tinha uma aba antiga com `aug1v1` aberta precisa recarregar (o id do modo não é salvo em lugar
  nenhum; só o kit vai para o `localStorage`).
- Caos (D9 c, D12): mais escolhas por gatilho, gatilhos mais frequentes, `maxPicks` maior, +1 nível nos
  augments de atributo, tetos de renascimento caem, as exclusões "moles" caem, cada oferta garante 1 cartão de
  caos. Entram os 7 augments baratos: Glass Cannon, Executioner, Berserker, Thorns, Reload Shield,
  Bandoleer e Adrenal Surge. Wildfire, Phoenix e Dash ficam para depois (peças novas no jogo base).
- História (D6 a D8): escolha individual, o gatilho é do grupo; checkpoint = os passos da missão até o M5
  ter salas seguras (D7); os colegas veem as escolhas uns dos outros, só na história (D8 b). Sem relógio,
  o jogo não pausa. Bloodlust, Blast Ward e Adrenaline Rush ficam de fora; Fleet Foot e Regeneration com
  teto 2. Os zumbis entram no gancho dos augments para os efeitos de dano valerem contra eles.
- Valores desta fatia (afinar no playtest): Deathmatch, 1 antes e 1 a cada 5 abates (máx. 3); Team
  Deathmatch, 1 antes e 1 a cada 4 abates do time para cada jogador do time (máx. 4); Gungame, 1 antes e 1
  a cada 4 abates (máx. 3), sem os treinos por família e sem Death Blast, com o novo Gun Training; 15 s na
  janela antes da partida, 20 s no meio dela, fila de no máximo 2 escolhas; tetos de 2 níveis em
  Grenadier, Supply Cache e Adrenaline Rush nos modos com renascimento.
