# 0008. Augments estilo roguelike

- Data: 2026-12-15 (decidida pelo usuário, item M3 do `ROADMAP.md`)
- Situação: aceita. Os modos `aug1v1` e `aug2v2` foram substituídos pela opção da sala, veja
  `0012-augments-option.md`

## Contexto

O M3 pedia melhorias que o jogador escolhe entre as rodadas e que se acumulam durante a partida. O
`ROADMAP.md` deixava em aberto o catálogo, quando a escolha aparece, se os adversários veem os
augments e se há raridades. O usuário também pediu efeitos além dos atributos (gelo, fogo, roubo
de vida), estudados em `docs/design/augments-effects.md`.

## Decisão

- **Quando:** no intervalo entre as rodadas. Cada jogador recebe **3 opções sorteadas só para
  ele** (sem repetir entre si) e escolhe **1**. A escolha vale a partir da rodada seguinte. Não há
  escolha antes da primeira rodada nem depois da última.
- **Tempo:** o intervalo dos modos com augments é de **15 s** (`AUGMENT_INTERMISSION`, era 6 s).
  Quem não escolhe até o fim recebe **uma das 3 opções sorteada ao acaso**.
- **Catálogo v1:** 18 augments, 12 atributos e 6 efeitos, sem raridades, em
  `client/src/arena/augments.ts` (lista em `AugmentCatalog`, números em `AugmentValues`):
  Thick Skin, Blast Ward, Fleet Foot, Adrenaline Rush, Quick Hands, Field Medic, SMG Training,
  Rifle Training, Shotgun Training, Supply Cache, Grenadier, Regeneration, Vampirism, Frostbite,
  Incendiary Rounds, Bloodlust, Death Blast e Second Wind.
- **Acúmulo:** o mesmo augment pode ser escolhido de novo, até o limite do próprio augment (1 a 3
  vezes, campo `max`). Quem chegou ao limite não vê mais esse augment nas opções. Uma partida nova
  zera tudo.
- **Escondido dos adversários:** as opções e as escolhas ficam só no anfitrião
  (`AugmentDraft`). Cada jogador recebe uma mensagem `augments` com o próprio estado; nada vai no
  `ArenaLobbyState`, que todos recebem, nem no placar. Os colegas de time também não veem. Os
  augments **não usam perks, papéis nem tamanho**, porque o jogo base manda a lista de perks de um
  jogador a todos que o veem.
- **Modos:** dois modos novos no lobby, **Augments 1v1** (`aug1v1`) e **Augments 2v2** (`aug2v2`).
  São o `classicRules` de 1v1 e 2v2 com `augments: true`, `intermission` de 15 s e o loadout
  `giveAugmentKit` (o kit mais os augments). Os modos existentes não mudam.
- **Aplicação:** no anfitrião, em `applyAugments`, chamado pelo `loadout` no começo de cada
  rodada. Os efeitos de combate envolvem `damage`, `recalculateSpeed` e `doAction` de cada `Player`
  da partida; a regeneração e o fogo rodam em `updateAugments`, chamado por `ArenaGame.update`.
- **Vida máxima** não entrou: a vida é limitada a 100 no `Player` e o cliente só conhece 100. Ficou
  Thick Skin e Regeneration no lugar.

## Consequências

- Um augment novo é uma entrada em `AugmentCatalog` e em `AugmentValues` mais o efeito em
  `augmentEffects.ts`; o teste confere que o catálogo e os números batem.
- O servidor do jogo (`server/`) não mudou. Se mudarem as assinaturas de `Player.damage`,
  `recalculateSpeed` ou `doAction`, o typecheck acusa.
- Efeito que o jogo já mostra (lentidão, pressa, explosão) continua visível ao adversário; só não
  se sabe qual augment o causou. O fogo não tem sprite.
- No 2v2 um abate conta quando o inimigo é derrubado, então Bloodlust e Death Blast disparam
  nessa hora.
- As ideias que ficaram para depois estão em `docs/design/augments-effects.md`.