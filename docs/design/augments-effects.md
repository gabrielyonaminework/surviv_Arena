# Augments de efeito: o que o motor já tem e o que fica para depois

Complemento do M3 (`ROADMAP.md`), a pedido do usuário: além de atributos (mais vida, mais
velocidade), os augments podem ser **efeitos** (gelo, fogo, roubo de vida...). Este documento lista o
que o motor do survev já oferece, as ideias de augment inspiradas no gênero e o que entrou na v1.

O catálogo da v1 está em `client/src/arena/augments.ts` (números em `AugmentValues`, lista em
`AugmentCatalog`) e o que cada um faz está em `client/src/arena/augmentEffects.ts`.

## 1. O que o motor já tem

Custos: "rede" é o que o efeito manda aos clientes além do normal; "tick" é o trabalho do anfitrião
por atualização (o jogo roda a 100 ticks por segundo).

| Peça do motor | O que faz | Como ligar a partir de um evento | Rede | Tick |
|---|---|---|---|---|
| `Player.freeze(tipo, ori, duração)`, `frozen` (explosões `explosion_snowball`, `explosion_coconut`...) | Reduz a velocidade em `GameConfig.player.frozenSpeedPenalty` (3) e mostra o sprite de congelado | Chamar `freeze` no alvo quando uma bala o acerta (gancho no dano) | Já vai no estado público do jogador (`frozen`, `frozenType`, `frozenOri`) | Quase nulo: um contador |
| `Player.giveHaste(tipo, duração)` (`Windwalk`, `Takedown`, `Inspire`) | Soma `hasteSpeedBonus` (4,8) à velocidade; mostra o efeito de pressa | Chamar no abate, ao curar, ao recarregar | `hasteType` e `hasteSeq` públicos | Quase nulo |
| `Player.protect(segundos)` (`protectionTicker`) | Ignora todo o dano; a arena já usa na proteção ao nascer | Chamar em qualquer evento | Efeito visual de escudo para todos | Nulo |
| `healEffect` / `healEffectTicker` | Só o brilho de cura em volta do jogador | Ligar `healEffectTicker = 0.5` ao curar | Um bit público | Nulo |
| `lastStandEffect` | Só o brilho de "quase morto" (usado pelo perk `lifeline`) | Ligar `lastStandEffectTicker` | Um bit público | Nulo |
| `Player.health`, `boost`, `damageTaken`, `kills` | Vida, adrenalina e contadores. `health` vai de 0 a 100 e a tela só conhece 100: **não há "vida máxima" maior** sem mexer no protocolo | Somar direto (curar no abate, roubo de vida) | Normal | Nulo |
| `Player.damage(params)` | Ponto único por onde passa todo o dano (balas, explosões, gás, sangramento), com `source`, `gameSourceType`, `isExplosion`, `damageType` e `armorPenetration` | Envolver o método em cada `Player` da partida (o que a v1 faz) para alterar o dano, e olhar `damageTaken` e `dead`/`downed` depois para saber acerto e abate | Nenhuma | Uma chamada extra por dano |
| `Player.recalculateSpeed`, `doAction(item, tipo, duração)` | Velocidade por tick e a duração de recarregar, curar e reanimar | Envolver o método (a v1 faz) | Nenhuma | Uma multiplicação |
| `Player.incrementFat` / `decrementViewDistance` (potato) | Aumenta o tamanho do jogador; reduz o campo de visão | Chamar no acerto | Muda `scale` e o zoom: **todos veem** o tamanho | Quase nulo |
| `Player.initLastBreath`, perks `final_bugle`, `inspiration`, `combat_stims` | Corneta que dá pressa ao time; cura ao causar dano | Só pelos perks | Perks vão para todos | Pouco |
| Perks e papéis (`addPerk`, `PerkProperties`: `steelskin`, `flak_jacket`, `firepower`, `endless_ammo`, `windwalk`, `takedown`...) | Dezenas de efeitos prontos | `player.addPerk(nome)` | **A lista de perks vai no estado completo do jogador, que todos que o veem recebem.** Por isso a v1 não usa perks: revelariam o augment ao adversário. Vários também mudam `scale` | Pouco |
| `ExplosionBarn.addExplosion(tipo, pos, camada, dano)` (`explosion_frag`, `explosion_usas`, `explosion_rounds`...) | Explosão com dano, raio e estilhaços; causa dano em quem estiver no raio (inclusive o dono) | Chamar no abate, num acerto, ao recarregar | Uma explosão por evento, como uma granada | Um raio de testes de linha por explosão |
| `BulletBarn.fireBullet` e as flags da bala (`splinter`, `apRounds`, `highVelocity`, `combatStims`, `damageMult`, `speedMult`, `distanceMult`, `canReflect`) | Balas especiais: estilhaçar, perfurar colete (`armorPenetration`), mais rápidas, ricochete em panelas | As flags saem do perk do atirador em `weaponManager.ts`; nos augments seria preciso ler o augment ali | Cores de rastro | Pouco |
| `InventoryManager.set/get/getMaxCapacity` | Itens e munição, limitados pela mochila | No começo da rodada (a v1 faz) ou em qualquer evento | Normal | Nulo |
| `Gas.startWith(estágios)`, `Game.willRespawn`, `Game.onPlayerKilled(player, killer, params)` | Ganchos do jogo base e da arena | `onPlayerKilled` já avisa de cada abate (usado pelo Gungame) | Nenhuma | Nulo |
| Marcar jogadores no mapa (`mapIndicator`, `timeUntilHidden`) | Só nos modos facção/cobalt | Precisa de peça nova nos modos da arena | Mapa | Médio |

Resumo: **o gancho que faltava era um ponto único de dano, abate e velocidade por jogador**. A v1 o
coloca em `augmentEffects.ts`, envolvendo `damage`, `recalculateSpeed` e `doAction` de cada `Player`
da partida em vez de mudar as classes do servidor (nenhuma linha do `server/` mudou).

## 2. Ideias e o que entrou

"Motor" diz se dá com o que existe (`sim`) ou se precisa de uma peça nova. **v1** são os augments
do catálogo atual; o resto fica como ideia.

### Atributos

| Nome | Efeito | Gatilho | Base no motor | Custo | Versão |
|---|---|---|---|---|---|
| Thick Skin | Menos 8% do dano recebido, até 3 vezes | Todo dano que não é gás | Gancho em `damage` | Nulo | v1 |
| Blast Ward | Menos 30% do dano de explosão, até 2 vezes | Dano de explosão (`isExplosion`) | Gancho em `damage` | Nulo | v1 |
| Fleet Foot | 6% mais velocidade, até 3 vezes | Todo tick | Gancho em `recalculateSpeed` | Nulo | v1 |
| Adrenaline Rush | Começa a rodada com 25 de adrenalina por nível (cura e velocidade) | Início da rodada | `Player.boost` no `loadout` | Nulo | v1 |
| Quick Hands | Recarrega 15% mais rápido, até 3 vezes | Ao começar a recarregar | Gancho em `doAction` | Nulo | v1 |
| Field Medic | Usa itens de cura 25% mais rápido, até 2 vezes | Ao usar um item de cura | Gancho em `doAction` | Nulo | v1 |
| SMG, Rifle e Shotgun Training | Mais 10% de dano com armas de 9mm/.45/.50, de 5.56/7.62/.308 ou de 12 gauge, até 3 vezes cada | Dano causado por tiro | Gancho em `damage` com o `ammo` da arma | Nulo | v1 |
| Supply Cache | Começa a rodada com mais 5 bandagens e 1 kit de saúde | Início da rodada | `InventoryManager` no `loadout` | Nulo | v1 |
| Grenadier | Começa a rodada com mais 1 granada de fragmentação | Início da rodada | `InventoryManager` no `loadout` | Nulo | v1 |
| Regeneration | Cura 0,6 de vida por segundo | Todo tick | `Player.health` em `updateAugments` | Pouco | v1 |
| Vida máxima maior | 120 ou 150 de vida | Início da rodada | **Peça nova**: `health` é limitado a 100 em `Player` e o cliente desenha só até 100 | Protocolo e cliente | Depois |
| Pente estendido | Mais balas por pente | Início da rodada | O perk `firepower` faz isso, mas **revelaria o augment**. Precisa de um `maxClip` por jogador em `weaponManager.ts` | Pequeno | Depois |
| Mochila maior | Carrega mais munição e itens | Início da rodada | Subir `backpack` (nível 3) já funciona; o nível também aparece no corpo do jogador | Nulo, mas visível | Depois |
| Ficar invisível parado no arbusto | Some para os outros após ficar parado | Sem mover por 2 s | **Peça nova**: o servidor decide o que cada cliente vê (`visibleObjects`) | Médio | Depois |

### Efeitos

| Nome | Efeito | Gatilho | Base no motor | Custo | Versão |
|---|---|---|---|---|---|
| Vampirism | Cura 10% do dano causado a inimigos, até 3 vezes | Acerto | `damage` + `damageTaken` | Nulo | v1 |
| Frostbite | O acerto deixa o inimigo lento por 0,6 s (mais 0,4 s por nível, até 2) | Acerto | `Player.freeze` | Um estado público (já existe) | v1 |
| Incendiary Rounds | O acerto queima o inimigo: 4 de dano por segundo por 3 s (renovado a cada acerto, até 2 níveis) | Acerto | Dano ao longo do tempo em `updateAugments` (`Bleeding` ignora colete, o abate continua com o dono) | Pouco | v1 |
| Bloodlust | O abate cura 25 de vida e dá 2 s de pressa, até 2 vezes | Abate (ou derrubada) | `damage` + `giveHaste` | Nulo | v1 |
| Death Blast | O abate faz uma explosão pequena onde o inimigo caiu (`explosion_usas`: 42 de dano e estilhaços) | Abate | `ExplosionBarn.addExplosion`; o dono não leva o dano por 0,5 s e há 1 s de espera | Uma explosão | v1 |
| Second Wind | Uma vez por rodada, se um golpe deixa a vida abaixo de 25, cura 35 (até 2 vezes) | Dano recebido | `damage` + `healEffectTicker` | Nulo | v1 |
| Escudo ao recarregar | 0,5 s de proteção ao começar a recarregar | Recarga | `Player.protect` no gancho de `doAction` | Nulo, mas forte demais sem espera longa | Depois |
| Caçador | Mais 25% de dano em quem está com menos de 40% de vida | Dano causado | `damage` (ler `health` do alvo) | Nulo | Depois |
| Granada extra por abate | Ganha 1 granada a cada abate | Abate | `InventoryManager` no gancho de abate | Nulo | Depois |
| Recarga instantânea a cada N tiros | Os tiros contam e o N-ésimo recarrega o pente | Tiro | **Peça nova**: contar tiros em `weaponManager.ts` (hoje só o gancho de dano existe) | Pequeno | Depois |
| Dash curto | Um impulso na direção do movimento com recarga de 8 s | Tecla nova | **Peça nova**: tecla e mensagem de entrada no cliente e no protocolo; no servidor é mover a posição com colisão | Médio | Depois |
| Ricochete | A bala bate nas paredes e acerta de novo | Tiro | **Peça nova**: `reflect` só vale em painéis (`pan`) e em `reflectBullets` de obstáculos | Médio | Depois |
| Perfuração | A bala atravessa o inimigo | Tiro | **Peça nova**: a bala para no primeiro jogador (`col.collidable`). Perfurar colete (`armorPenetration`) já existe e é fácil | Médio | Depois |
| Marcar o último atacante | O último a ferir você aparece no mapa por alguns segundos | Dano recebido | **Peça nova**: `lastDamagedBy` existe, mas falta um marcador no minimapa só para um jogador (`mapIndicator` é por papel) | Médio | Depois |
| Tiros que derrubam itens | O acerto faz o inimigo largar um item | Acerto | `Player.dropRandomLoot` (os modos sem itens no chão, como o Gungame, não poderiam usar) | Pouco | Depois |
| Mais dano com pouca vida (Brotato/Risk of Rain) | Quanto menos vida, mais dano | Dano causado | `damage` | Nulo | Depois |
| Ressurreição única (Hades) | Morre uma vez e volta com 50% | Dano fatal | `Player.respawn` no gancho de morte; o jogo base trata a morte antes do gancho, então precisa tratar `willRespawn` | Médio | Depois |

## 3. Como os efeitos são escondidos do adversário

- Nenhum efeito usa perk, papel, `scale` ou item novo: o que sai do anfitrião é o estado normal
  do jogador.
- Os efeitos que o jogo já mostra ao atacar (o jogador lento, a pressa, a explosão) continuam
  visíveis, porque são consequências no jogo. O que fica escondido é **qual augment** causou isso.
- As escolhas, as opções e a lista do jogador nunca entram em `ArenaLobbyState` (o estado que vai
  para todos). Cada convidado recebe só a mensagem `augments` com o próprio estado
  (`AugmentDraft.view`).

## 4. Limites conhecidos da v1

- O fogo não tem sprite próprio: o inimigo só vê a vida descer.
- Os ganchos são aplicados por instância de `Player` com `player.damage = ...`. Se o servidor
  mudar a assinatura desses métodos, o typecheck avisa, mas o comportamento deve ser conferido nos
  testes (`tests/src/augments.test.ts`).
- Um abate em time conta quando o inimigo é derrubado (no 2v2 o `Player` fica `downed` antes de
  morrer), então Bloodlust e Death Blast disparam na derrubada.
