# Modo Arena (1v1 · 2v2 · 3v3 · 1v1v1 · Deathmatch · Team Deathmatch · Gungame · História, peer to peer)

Partidas curtas por rodadas em mapas pequenos. Quem cria a sala hospeda a partida no próprio
navegador; os outros jogadores conectam direto nele via WebRTC. O servidor só é usado para os
jogadores se encontrarem (código da sala) e trocarem os dados de conexão.

## Como jogar

1. No menu principal, clique em **Arena 1v1 · 2v2 · 3v3 · 1v1v1**.
2. Escolha o kit e o modo e clique em **Create room**. Compartilhe o **link de convite** (clique no código para
   copiar): ele leva o código de 8 caracteres e um segredo depois do `#`. Só o código não basta para entrar.
3. Os amigos abrem o link (ou clicam em **Arena**, colam o link no campo e clicam em **Join room**), depois em **Ready**.
4. Com todos os times completos e todos prontos, o anfitrião clica em **Start match**. O anfitrião
   pode completar um time com bots (**+ bot**, veja a seção "Bots").

Modos:

- **1v1, 2v2 e 3v3**: dois times (azul e vermelho).
- **1v1v1**: free for all com 3 jogadores (azul, vermelho e verde), cada um por si. Vence a rodada
  quem ficar vivo por último.
- **Deathmatch** e **Team Deathmatch**: com renascimento, valem por abates (veja a seção
  "Deathmatch e Team Deathmatch" abaixo).
- **Gungame**: free for all (2 a 4 jogadores) com renascimento; cada abate troca a sua arma pela
  próxima da lista de 12, e vence quem abater com a faca (veja a seção "Gungame" abaixo).
- **Augments** não é um modo: é uma opção da sala, ao lado do modo (**Augments** desligado, ligado ou
  **CAOS**), que o dono liga nos modos que a aceitam. Com ela, cada jogador escolhe 1 de 3 melhorias
  que valem até o fim da partida (veja a seção "Augments" abaixo). Os antigos modos "Augments 1v1" e
  "Augments 2v2" saíram: o equivalente é o 1v1 e o 2v2 com a opção ligada.
- **Story (co-op)**: missão cooperativa contra zumbis, de 1 a 4 jogadores, sem bots (veja
  [STORY.md](STORY.md), que também diz o que ela cobre do M5, e `docs/decisions/0011-story-mode.md`).

Regras:

- Os times nascem espalhados por igual ao redor do centro do mapa: lados opostos com 2 times,
  a 120° um do outro no 1v1v1 (o ângulo muda a cada rodada).
- Cada jogador recebe o kit escolhido (armas, colete, capacete, mochila, cura e granadas).
- A rodada começa quando todos conectam, com 3 segundos de contagem em que ninguém se move.
- O gás fecha rápido (a rodada dura no máximo ~1:30).
- A rodada termina quando só sobra um time vivo (nos modos em equipe, jogadores derrubados podem
  ser reanimados, como no modo normal). Se todos morrerem juntos, é empate.
- Vence a partida quem ganhar 3 rodadas. Entre as rodadas há 6 segundos de intervalo (15 s com a
  opção Augments ligada, para escolher a melhoria).

Kits disponíveis: Assault (AK-47 + M870), Marksman (Mosin + MP5), CQB (SPAS-12 + Vector) e
Rifleman (SCAR-H + MP220). Eles ficam em `client/src/arena/arenaTypes.ts` (`ArenaKits`).

## Arquitetura

```
 Anfitrião (navegador)                                    Convidado (navegador)
 ┌──────────────────────────────────────────┐            ┌──────────────────────────┐
 │ Web Worker: ArenaGame (server/src/game)  │            │ Game (cliente normal)    │
 │   ▲ postMessage                          │            │   ▲ RtcConnection        │
 │ ArenaHostSession ──── canal "game-N" ────┼── WebRTC ──┼───┘                      │
 │   │            └───── canal "ctl" (JSON) ┼────────────┼── ArenaGuestSession      │
 │   └─ LocalConnection ─► Game (cliente)   │            └──────────────────────────┘
 └──────────────────┬───────────────────────┘                       │
                    └────── /arena_signal (WebSocket, só sinalização) ┘
```

- **Simulação autoritativa no anfitrião**: o worker `client/src/arena/host/hostWorker.ts` roda a
  mesma classe `Game` do servidor dedicado (física, armas, dano, gás…), então as mecânicas e a
  sensação de controle são exatamente as do modo normal. Rodar num Web Worker mantém o tick
  estável mesmo com a aba do anfitrião em segundo plano.
- **Mesmo protocolo de rede**: cada rodada abre um canal de dados WebRTC confiável e ordenado com o
  protocolo binário normal do jogo. O cliente só troca o `WebsocketConnection` por um
  `RtcConnection` (`Game.tryJoinGameWithConnection`). O anfitrião joga pelo `LocalConnection`,
  sem passar pela rede.
- **Motor da arena**: `client/src/arena/host/arenaGame.ts` (`ArenaGame extends Game`) cuida dos
  tokens de entrada por jogador, dos grupos dos times, do nascimento em lados opostos e da
  contagem inicial. Tudo que muda de um modo para outro vem das regras (veja abaixo).
- **Mapa**: `shared/defs/maps/arenaDefs.ts` (mapa `arena`) tem cerca de 160×160 (200×200 no 3v3),
  sem rios, prédios nem aviões, e define estágios de gás próprios (`gameConfig.gasStages`). Os mapas
  feitos à mão estão em "Mapas".
- **Sinalização**: `client/src/arena/signal/` (interface `SignalTransport`) com três transportes, escolhidos por
  `?signal=http|worker|trystero`: `http` é `server/src/arenaSignal.ts`, uma rota WebSocket `/arena_signal` no
  servidor de API (o padrão); `worker` é o Cloudflare Worker de `workers/signal/` (um Durable Object por sala);
  `trystero` usa relays do Trystero (plano B). Todos só repassam oferta, resposta e candidatos ICE dentro da sala.
  Nenhum tráfego de jogo passa por eles. Decisão e passo a passo: `docs/decisions/0013-networking.md` e
  `HOSTING.md` ("Signaling on Cloudflare").
- **Código do servidor no navegador**: `client/vite-plugins/arenaHostPlugin.ts` troca
  `server/src/config.ts` (que usa `fs`) por `client/src/arena/host/serverConfig.ts`. O
  `node:util` usa o alias `nodeUtilShim.ts` definido em `vite.config.mts`.

Ganchos adicionados ao jogo base (sem mudar o comportamento dos modos normais):

- `Game.onPlayerJoined(player, joinData)`, chamado depois que o jogador entra e recebe o loadout.
- `JoinTokenData.arenaSlot`.
- `Game.canSpectate(player)`: quem assiste na arena só segue jogadores da partida (nunca um zumbi da história).
- `MapDef.gameConfig.gasStages` (opcional; sem ele, valem os estágios normais).
- Os valores padrão de `config.ts` foram para `configDefaults.ts`, que não depende do Node.

## Regras por modo (`ArenaRules`)

`client/src/arena/arenaRules.ts` declara as regras de cada modo. `ArenaGame` recebe um
`ArenaRules` no construtor e não tem lógica de modo própria; o worker escolhe o objeto com
`getArenaRules(mode)`. Um modo novo é um objeto novo, não uma cópia de `ArenaGame`.

```ts
interface ArenaRules {
    id: string;
    teamSize: number; // jogadores por time (1 = cada um por si)
    teamCount: number;
    maps: MapDefKey[]; // mapas que o modo aceita, o primeiro é o padrão (veja "Mapas")
    gas: boolean; // o gás começa a fechar quando a rodada começa
    roundsToWin: number; // placar da partida: rodadas para vencer
    respawn: { type: "none" } | { type: "timed"; delay: number }; // renascimento (veja abaixo)
    spawnProtection: number; // segundos sem levar dano ao começar a rodada e a cada renascimento (0 = não)
    killsToWin?: number; // abates para vencer; com ele o placar e a tela mostram abates
    timeLimit?: number; // segundos; passado o tempo, `victory` é chamada a cada tick
    overtime?: { gasStages: StageData[] }; // o que acontece quando `victory` pede overtime (veja abaixo)
    levels?: ArenaLevels; // níveis por abate (Gungame, veja abaixo)
    noLoot?: boolean; // sem itens no chão: os mortos não largam nada e ninguém pega ou larga itens
    augmentModes?: ArenaAugmentModeRules; // o que o modo aceita de augments (undefined: o lobby não oferece a opção)
    augments?: ArenaAugmentRules; // como rodam na partida, só com a opção da sala ligada: `getArenaRules(modo, opção)`
    noBots?: boolean; // o lobby não oferece bots (história)
    intermission?: number; // segundos entre as rodadas (`ARENA_ROUND_INTERVAL`, 6, quando não existe)
    loadout(player, arenaPlayer, level): void; // o que o jogador recebe ao entrar na rodada; level é 0 sem `levels`
    // time vencedor, -1 empate, { overtime: times } para prorrogar, undefined para seguir
    victory(round: ArenaRoundView): ArenaRoundResult | { overtime: ArenaTeam[] } | undefined;
}

interface ArenaRoundView {
    aliveTeams: ArenaTeam[]; // times com alguém vivo
    kills: number[]; // abates contra outros times, por time
    levels?: number[]; // melhor nível de cada time, só em modo com `levels`
    elapsed: number; // segundos desde o começo da rodada
    overtime?: ArenaTeam[]; // times que ainda disputam o overtime (undefined antes dele)
}
```

Os modos atuais (`ArenaModeRules`) usam `giveArenaKit` (o kit escolhido) como loadout e
`eliminationVictory` (vence o último time vivo, empate se todos morrem juntos) como vitória, com
gás ligado, mapa `arena`, renascimento `none`, sem proteção e 3 rodadas para vencer a partida.

Como criar um modo:

1. Declare um `ArenaRules`, normalmente copiando o de um modo atual e trocando só o que muda
   (`{ ...getArenaRules("2v2"), id: "meu-modo", victory: ... }`).
2. Para ele aparecer no lobby, inclua o id em `ArenaMode` / `ArenaModes` (`arenaTypes.ts`) com
   seu tamanho de time, e a entrada em `ArenaModeRules`.

Limites e ganchos deixados para os próximos itens:

- `victory` é chamada quando um jogador morre ou sai e, se a regra tem `timeLimit`, a cada tick
  depois que o tempo acaba (`ArenaGame.update`). Sem `timeLimit` não há chamada por tempo.
- O renascimento só tem o tempo de espera. O ponto de nascimento por time fica para o modo que
  precisar. A proteção ao nascer é `spawnProtection` (veja abaixo).
- O placar da partida é por rodadas (`roundsToWin`). Os abates de cada time chegam à tela por
  `ArenaSession.scoreboard` (mensagem `score`, 2 vezes por segundo), só em modos com `killsToWin`.
- Uma partida de 1 rodada (`roundsToWin: 1`) termina também em empate; os outros modos repetem a
  rodada empatada.
- A troca de kit (tecla K) continua valendo na próxima rodada: o `loadout` roda quando o jogador
  entra na rodada e lê o kit de `ArenaRoundPlayer.kit`. Em modo com renascimento, a troca também
  vale no próximo renascimento (o anfitrião avisa o worker, `ToWorkerMsg` `setKit`).

### Renascimento (`respawn: { type: "timed", delay }`)

Com `respawn` diferente de `none`, quem morre volta a jogar na mesma partida, `delay` segundos
depois, **no mesmo objeto `Player` do servidor**, sem reconectar. O `ArenaGame` só reage à regra;
Deathmatch e Team Deathmatch a usam, e os modos novos (M2) a ligam.

Como funciona:

1. `Player.kill` chama `Game.willRespawn(player)`. O `ArenaGame` responde sim (e agenda a volta)
   para jogadores da partida que ainda estão conectados, enquanto a rodada não acabou. Esse
   jogador **não recebe a mensagem de fim de jogo**: o cliente não mostra a tela final e segue
   controlando o jogador (a câmera fica no corpo até ele voltar).
2. A morte é a de sempre: os itens caem no chão, o inventário é limpo e o jogador sai de
   `livingPlayers`, do grupo e da conta de vivos. Por isso quem espera **não conta como vivo**
   para `eliminationVictory` e para a `victory` em geral.
3. Quem está **caído** (knocked) nos modos em equipe continua podendo ser levantado, como no modo
   normal. Só renasce depois de morrer de fato (sangrar até morrer, ser finalizado ou todo o grupo
   cair).
4. Passado o `delay`, `ArenaGame` escolhe o ponto, chama `Player.respawn(pos)` e depois
   `rules.loadout(player, arenaPlayer)` com o kit atual.
5. `Player.respawn` zera vida (cheia), impulso, ações, efeitos, itens (volta ao que um jogador
   recebe ao entrar, `giveDefaultItems`), posição e camada, e devolve o jogador aos vivos. Ficam:
   nome, grupo/time, abates (`kills`, `killedIds`) e dano causado.
6. Ponto de nascimento: até 200 pontos aleatórios do mapa, sem obstáculo, água ou gás. Vale o
   primeiro a pelo menos `GameConfig.player.minSpawnRad` (25) de qualquer inimigo vivo; se nenhum
   serve, o mais distante. Sem ponto algum, usa o ponto do time do início da rodada.
7. Se a rodada acaba enquanto o jogador espera, ele recebe a mensagem de fim que foi poupada.
   Quem sai da sala enquanto espera não volta.

Espectadores: quem acompanha um jogador que morreu troca de alvo depois de 2 s se houver outro
vivo; senão continua nele e o vê voltar.

Limites: não há contagem regressiva na tela do renascimento (o jogador vê o próprio corpo), e
com um colega esperando para voltar o jogador não é derrubado, morre direto (a regra do grupo
conta o colega como morto).

## Deathmatch e Team Deathmatch

Dois modos separados no lobby, em `ArenaModeRules` (`dm` e `tdm`), as duas regras vêm de
`deathmatchRules`:

| | Deathmatch (`dm`) | Team Deathmatch (`tdm`) |
|---|---|---|
| Times | cada jogador é o seu (até 4: azul, vermelho, verde, amarelo) | 2 times (azul e vermelho) |
| Jogadores | 2 a 4 | 2 ou 3 por time, o mesmo nos dois |
| Mapa | `arena` pequeno | `arena` grande (time de até 3) |

Regras comuns (constantes `DEATHMATCH_*` em `arenaRules.ts`):

- Uma rodada só (`roundsToWin: 1`): vence quem chegar a **15 abates** primeiro (`killsToWin`); se
  os **8 minutos** (`timeLimit`) acabarem, vence quem tiver mais abates, e empate no topo vai para
  o **overtime** (seção abaixo). A regra é `killsVictory(killsToWin, timeLimit, overtime)`; sem o
  terceiro argumento, o empate no topo é empate da partida (`-1`).
- No Team Deathmatch os abates do time somam. Abate no próprio time não conta: colegas não se
  causam dano e o jogo só conta abates contra outro time (`Player.kill`); suicídio também não conta.
- Renasce **3 s** depois de morrer (`respawn: { type: "timed", delay: 3 }`), com o kit escolhido.
- **2 s sem levar dano** quando a rodada começa (depois da contagem) e a cada renascimento
  (`spawnProtection`, `Player.protect`). Qualquer dano é ignorado (tiro, explosão, queda no gás).
  Para mostrar, o jogador solta as partículas azuis do efeito "last stand" que o cliente já
  desenha (`lastStandEffect`): nenhum campo novo na rede, mas o efeito é discreto e depende do
  traje (partículas de impulso).
- **Sem gás** (`gas: false`), a não ser no overtime.
- Na tela: tempo restante, "FIRST TO 15" e os abates de cada time (cores dos times; "YOU" marca
  o seu no Deathmatch). No overtime, "OVERTIME · LAST ALIVE" no lugar do tempo e da meta de abates.
  No fim, VICTORY, DEFEAT ou DRAW com o placar de abates.
- O jogo base só esconde o "Waiting for players..." quando o gás começa; sem gás, o `ArenaUi`
  o esconde 1 s depois do começo da rodada.

### Overtime (`ArenaRules.overtime`)

Quando o tempo acaba com empate no topo, `killsVictory` responde `{ overtime: [times empatados] }`
em vez de `-1` e o `ArenaGame` (`_startOvertime`) faz o seguinte, uma vez:

1. **Só os empatados ficam.** No Deathmatch são os jogadores empatados; no Team Deathmatch, os times
   empatados com todos os jogadores (com 2 times, empate no topo é sempre os dois). Os outros saem
   da rodada: quem estava vivo morre (sem abate para ninguém, mensagem de gás no registro de
   mortes), quem esperava para renascer não volta. Eles **não recebem a tela de fim de jogo**: o
   servidor põe o cliente deles para seguir (`Client.spectating`) um jogador que ainda luta, o
   mesmo mecanismo de espectador do jogo base, e troca de alvo quando ele morre. Seguem assim até
   a rodada acabar, quando a tela de resultado da arena (VICTORY, DEFEAT ou DRAW) aparece.
2. **Sem renascer.** Os empatados que esperavam para renascer voltam uma última vez, no início do
   overtime, em um ponto longe dos inimigos e dentro do primeiro círculo seguro. Todos os empatados
   (os que voltaram e os que estavam vivos, inclusive caídos, que são levantados) ficam com vida
   cheia e recebem `rules.loadout` de novo (kit completo, munição cheia). Quem morrer depois fica
   morto e vira espectador como os outros. Sem proteção ao nascer.
3. **O gás fecha rápido.** `Gas.startWith(stages)` troca os estágios do mapa por
   `overtime.gasStages` e começa a fechar. No Deathmatch são `DEATHMATCH_OVERTIME_GAS` em
   `arenaRules.ts`, constante fácil de ajustar (`rad` é fração do tamanho do mapa, `damage` é por
   tick de gás, a cada 2 s):

   | Estágio | Modo | Duração | Raio | Dano |
   |---|---|---|---|---|
   | 1 | espera (mostra o círculo) | 5 s | 0,30 | 4 |
   | 2 | fecha | 20 s | 0,30 | 4 |
   | 3 | espera | 5 s | 0,12 | 8 |
   | 4 | fecha | 15 s | 0,12 | 8 |
   | 5 | espera | 3 s | 0 | 14 |
   | 6 | fecha | 12 s | 0 | 20 |

   Total de 60 s. O gás só aparece no overtime: antes dele o Deathmatch continua sem gás.
4. **O último vivo vence.** A partir daí `victory` recebe `ArenaRoundView.overtime` e age como
   `eliminationVictory`: vence o último jogador (ou time) vivo. Os abates do overtime continuam no
   placar, mas não decidem. Se todos morrerem juntos, é empate (`-1`, "Nobody survived the
   overtime"). Durante o overtime a vitória só é decidida no fim de cada tick do jogo
   (`ArenaGame.update`), depois de contar todas as mortes do tick; assim duas mortes no mesmo tick
   do gás são empate, e não vitória de quem aparece por último na lista.

O `ArenaScoreboard` enviado ao HUD ganhou `overtime` (o anfitrião manda a cada 500 ms). Uma regra com
`overtime` indefinido (todos os outros modos) nunca entra em overtime: `ArenaGame` trata um pedido
de overtime sem `rules.overtime` como empate.

Limites conhecidos: se quase todos saem no meio da partida, o jogador que fica espera o tempo
acabar (a partida só termina por abates ou tempo); a proteção não termina ao atirar.

## Gungame

Modo `gungame`, em `ArenaModeRules` (função `gungameRules`, parte de `deathmatchRules`). Decisões
em `docs/decisions/0007-gungame-rules.md`.

- Cada um por si, **2 a 4 jogadores** (como o Deathmatch), uma rodada, sem gás, **8 min**,
  renasce em **3 s** com **2 s** de proteção, e empate no topo vai para o **overtime** (igual ao
  do Deathmatch: só os empatados ficam, o último vivo vence, `DEATHMATCH_OVERTIME_GAS`).
- **12 níveis, 1 abate por nível.** `GUNGAME_WEAPONS` (em `arenaRules.ts`, é só editar a lista):
  SCAR-H, AK-47, M4A1-S, MP5, Vector, SPAS-12, M870, MP220, DEagle 50, M1911, M9 e a faca
  (`bowie`). Nos níveis de arma de fogo o jogador usa só essa arma (a faca fica
  nos punhos); no último só tem a faca. O abate com a faca vence (`levelsVictory`).
- **Morrer não rebaixa. Morrer para uma arma branca (qualquer `melee`, inclusive os punhos)
  rebaixa 1 nível**, nunca abaixo do primeiro (`ArenaLevels.meleeDeathPenalty`). Quem morreu volta
  com a arma do seu nível.
- A arma nova entra na hora do abate, carregada e com a munição da mochila cheia
  (`giveGungameWeapon`); colete, cura e o resto não mudam (subir de nível não cura).
- **Equipamento fixo e igual para todos** (`GUNGAME_GEAR`): capacete e colete nível 2, mochila
  nível 2, luneta 2x, 10 bandagens, 1 kit de saúde e 2 refrigerantes. Sem granadas. O kit
  escolhido no lobby não vale (o lobby mostra "Same gear for everybody").
- **Sem itens no chão** (`noLoot: true`, `Game.allowsLoot()`): o morto não larga nada, e
  `Player.pickupLoot` e `Player.dropItem` não fazem nada. Assim ninguém pula nível com arma do
  chão, nem ganha cura ou colete extra. Os itens do mapa continuam visíveis, mas não dá para pegar.
- No overtime os níveis não mudam (só vale sobreviver).
- Tela: no topo, o nome de cada jogador, o nível (`7/12`) e a arma em uso; quem está na faca
  aparece com **KNIFE** em vermelho. A tela de fim mostra os níveis.

Ganchos genéricos que o modo adicionou (os outros modos não mudam):

- `ArenaRules.levels` (`ArenaLevels`: `weapons`, `meleeDeathPenalty`, `giveWeapon`), `noLoot` e o
  terceiro argumento `level` do `loadout`; `ArenaRoundView.levels` e `ArenaScoreboard.levels`.
- `Game.onPlayerKilled(player, killer, params)`, chamado em `Player.kill` antes de checar o fim do
  jogo. `killer` é quem recebe o abate (indefinido em suicídio, gás e abate no próprio time).
  `ArenaGame` o usa para subir e descer níveis.
- `Game.allowsLoot()` (padrão `true`).

## Augments

Os augments são uma **opção da sala** (`ArenaLobbyState.augments`: `off`, `normal` ou `chaos`), que só o
anfitrião muda no lobby e todos veem. No lobby é uma caixa **Augments** ao lado do modo, de três
estados: 1º clique liga (☑, Normal), 2º clique fica vermelha com a palavra **CAOS**, 3º clique
desliga. É um botão com `role="checkbox"` (`aria-checked` `true`, `mixed`, `false`), então funciona
com o teclado, e cada estado tem texto, não só cor. Convidados veem o estado e não mudam. Modo que não
aceita augments não mostra a caixa (`modeHasAugments`). O que cada modo faz com a opção vem de
`ArenaRules.augmentModes`; `getArenaRules(modo, opção)` devolve as regras resolvidas (`augments`, com o
`loadout` do modo seguido de `applyAugments` e o intervalo de escolha). Sem a opção, ou num modo sem
suporte, as regras são as do modo como sempre foram.

Cada modo diz **quando e quantas** escolhas o jogador tem (`ArenaAugmentRules.triggers`) e o que fica de
fora do catálogo nele. Valores iniciais, a afinar no playtest:

| Modo | Quando (perfil Normal) | Máx. | Fica de fora ou limitado |
|---|---|---|---|
| 1v1, 2v2, 3v3, 1v1v1 | 1 escolha em cada intervalo entre rodadas (15 s) | 4 | nada |
| Deathmatch | 1 antes da partida (janela de 15 s) e 1 a cada 5 abates do jogador (o 5º e o 10º) | 3 | Grenadier, Supply Cache e Adrenaline Rush com teto 2 (voltam a cada renascimento) |
| Team Deathmatch | 1 antes da partida e, a cada 4 abates do **time** (4º, 8º e 12º), 1 para cada jogador do time | 4 | os mesmos tetos |
| Gungame | 1 antes da partida e 1 a cada 4 abates do jogador (o 4º e o 8º) | 3 | SMG, Rifle e Shotgun Training e Death Blast (a arma muda a cada abate), os mesmos tetos; entra o **Gun Training** (+6% de dano com qualquer arma) |

- **Janela antes da partida** (gatilho `start`): a fase `intermission` com a rodada 0, "CHOOSE YOUR AUGMENT".
  A partida começa quando todos escolheram ou em 15 s (quem não escolhe recebe um dos 3 ao acaso).
- **Escolha no meio da partida** (`kills`, `deaths`): o jogo não pausa. Aparece uma faixa pequena em baixo
  ("Augment ready · 20s") com os 3 cartões; passados 20 s sai um ao acaso. Até 2 escolhas ficam na fila, uma
  terceira decide a mais antiga ao acaso. No overtime nada novo é oferecido e o que estava aberto é decidido.
- **Como chega ao jogo:** o worker avisa cada abate (`augmentEvent`, só no anfitrião, nunca na rede); a
  sessão conta (`AugmentDraft.event`), sorteia e manda ao dono a mensagem `augments`; a escolha volta ao
  worker em `setAugments`, que dá só o augment novo (`grantAugment`) sem reaplicar os outros: o Second Wind
  não recarrega e o fogo não apaga. Quem está morto recebe a lista no renascimento, pelo `loadout`.
- **Catálogo por modo:** cada augment pode ter `needs`/`forbids` (capacidades do modo: `respawn`,
  `noRespawn`, `levels`, `noLoot`, `pve`, `team`) e o modo tem `exclude` (não equilibrado, volta no Caos) e
  `limits` (teto de níveis). `augmentPool` calcula o catálogo do modo; um teste percorre todos os modos.
- **Bots** sorteiam ao acaso na hora, sem relógio, em todo gatilho.

**História (co-op):** 1 escolha no começo da missão e 1 em cada checkpoint (máx. 3). Hoje os checkpoints são
os passos da missão: chegar ao mercado e quebrar as 4 caixas (`StoryGame` avisa com `augmentEvent`
`checkpoint`; com o M5 viram as salas seguras). **Sem relógio:** a faixa "Augment ready" fica até o jogador
clicar, o jogo não para e há zumbis; como a história não tem janela antes da partida, a primeira escolha já
vem dentro da missão. Cada jogador sorteia as suas 3 opções e escolhe a sua; o gatilho é do grupo. **Os
colegas veem as escolhas uns dos outros** (`teamSees`: linha "Squad · nome: augment" no HUD; as opções
continuam secretas), porque não há adversário humano a esconder. Fora do catálogo: Bloodlust (cada zumbi
curaria 25), Blast Ward (nenhum zumbi explode ainda) e Adrenaline Rush (some em segundos); Fleet Foot e
Regeneration com teto 2. **Efeitos contra zumbis:** o efeito de dano mora no `damage` de quem recebe, então
cada `ZombiePlayer` entra no gancho (`hookAugmentTarget`) quando a sala tem augments: bônus de dano,
Vampirism, Frostbite, fogo e Death Blast agora valem contra zumbi (a IA do zumbi respeita a lentidão). Medida
com 60 zumbis vivos: cerca de 0,3 ms a mais por tick (1,3 para 1,6 ms; o tick tem 10 ms).

Aceitam a opção o 1v1, o 2v2, o 3v3, o 1v1v1, o Deathmatch, o Team Deathmatch, o Gungame e a história.

### Perfil CAOS

Com a caixa em **CAOS** (vermelha) a sala usa o perfil `chaos`: mais escolhas, tetos maiores, o catálogo de
caos e menos exclusões. O que muda por modo (valores iniciais, a afinar no playtest):

| Modo | Escolhas no Caos | Máx. |
|---|---|---|
| 1v1, 2v2, 3v3, 1v1v1 | 1 antes da partida (janela de 15 s) e 2 em cada intervalo | 9 |
| Deathmatch | 2 antes da partida, 1 a cada 3 abates (3º, 6º, 9º, 12º) e 1 a cada 4 mortes (até 2) | 8 |
| Team Deathmatch | 2 antes, 1 a cada 3 abates do time para cada jogador do time, 1 a cada 4 mortes do jogador (até 2) | 8 |
| Gungame | 2 antes e 1 a cada 3 abates (3º, 6º, 9º) | 5 |
| História | 2 no começo e 2 em cada checkpoint | 6 |

- **Mais augments por oferta de caos:** cada oferta traz pelo menos 1 cartão do catálogo de caos, se ainda
  houver um que o jogador possa pegar (cartão em vermelho, "CAOS").
- **Tetos maiores:** +1 nível em cada augment de atributo (`CHAOS_EXTRA_STACKS`), e os tetos dos modos com
  renascimento (Grenadier, Supply Cache, Adrenaline Rush; Fleet Foot e Regeneration na história) caem.
- **Exclusões que caem:** no Gungame voltam SMG, Rifle e Shotgun Training e Death Blast; na história volta o
  Bloodlust (Blast Ward e Adrenaline Rush seguem fora, não têm o que fazer ali). O que **quebra** o modo
  (`needs`/`forbids`) nunca volta.

Os 7 augments de caos (`chaos: true` em `AugmentCatalog`; só aparecem no perfil CAOS, em qualquer modo que
aceita augments; o adversário não vê qual é, só o que o jogo já mostra):

| Augment | Efeito (por nível) | Limite |
|---|---|---|
| Glass Cannon | +30% de dano causado e +20% de dano recebido (tiros, golpes e explosões, não o gás) | 2 |
| Executioner | +25% de dano em quem está com menos de 40 de vida | 2 |
| Berserker | até +40% de dano quando a sua vida está em 0, sem bônus com a vida cheia | 2 |
| Thorns | devolve 15% do dano de tiro ou golpe recebido a quem causou (não explosão nem gás; sem laço entre dois com Thorns; a arma do dano devolvido é vazia para não custar nível no Gungame) | 2 |
| Reload Shield | 0,5 s de proteção ao começar a recarregar, no máximo 1 vez a cada 8 s (o escudo azul aparece para todos; nunca encurta a proteção que o jogador já tem) | 1 |
| Bandoleer | ganha 1 granada de fragmentação a cada abate (até o que a mochila leva) | 2 |
| Adrenal Surge | ao cair abaixo de 50 de vida por um golpe, 3 s de pressa, no máximo 1 vez a cada 12 s | 1 |

Ficam para depois (peça nova ou mais cara): Wildfire, Phoenix e Dash (`docs/design/augments-modes.md`).

Decisões em
`docs/decisions/0008-augments.md` (o catálogo e as regras da v1) e `docs/decisions/0012-augments-option.md`
(a opção da sala); o desenho completo em `docs/design/augments-modes.md`; o estudo dos efeitos que o
motor já tem e das ideias que ficaram para depois, em `docs/design/augments-effects.md`.

- **Escolha:** quando uma rodada termina e a partida continua, o anfitrião sorteia **3 augments
  diferentes para cada jogador** (sem os que já chegaram ao limite) e abre o intervalo de **15 s**
  (`AUGMENT_INTERMISSION`). O jogador clica em um dos cartões, na tela da partida ou na do lobby. Quem
  não escolhe a tempo recebe um dos 3 ao acaso (`AugmentDraft.autoPick`, antes de a rodada começar).
- **Acúmulo:** a escolha vale da rodada seguinte até o fim da partida e soma com as anteriores. O
  mesmo augment pode ser escolhido outra vez até o seu limite (`max`). Uma partida nova (e voltar ao
  lobby) zera tudo. Quem sai da sala perde os seus.
- **Sem raridades.** Atributos (`kind: "attribute"`) e efeitos (`kind: "effect"`) aparecem iguais.
- **Escondido:** o estado dos augments fica só no anfitrião (`AugmentDraft`, em `ArenaHostSession`).
  O que vai pela rede é a mensagem `augments` (`ArenaCtlMsg`) **só para o dono**, com as suas
  escolhas e opções (o convidado responde com `pickAugment`). O `ArenaLobbyState` e o placar, que todos
  recebem, não têm nada de augments. Os augments também não usam perks, papéis nem tamanho, que o
  jogo base manda a quem vê o jogador. O adversário vê só o que o jogo já mostra (um jogador
  lento, a pressa, uma explosão).
- **Aplicação:** `ArenaRoundPlayer.augments` leva as escolhas ao worker do anfitrião; o
  `loadout` das regras resolvidas dá o kit do modo e chama `applyAugments`
  (`client/src/arena/augmentEffects.ts`), que também envolve `damage`, `recalculateSpeed` e
  `doAction` de cada `Player` da partida. `ArenaGame.update` chama `updateAugments` (regeneração e
  fogo). O servidor do jogo (`server/`) não mudou. O efeito vale na rodada que começa (roda de novo
  quando o `loadout` roda, por exemplo num renascimento).

Catálogo v1 (`AugmentCatalog` e `AugmentValues` em `client/src/arena/augments.ts`; o número é por
nível, e o limite é o de níveis):

| Augment | Efeito | Limite |
|---|---|---|
| Thick Skin | recebe 8% menos dano (não vale para o gás) | 3 |
| Blast Ward | recebe 30% menos dano de explosão | 2 |
| Fleet Foot | 6% mais velocidade | 3 |
| Adrenaline Rush | começa a rodada com 25 de adrenalina | 3 |
| Quick Hands | recarrega 15% mais rápido | 3 |
| Field Medic | usa itens de cura 25% mais rápido | 2 |
| Gun Training | 6% mais dano com qualquer arma de fogo (só no Gungame, `needs: levels`) | 3 |
| SMG Training | 10% mais dano com armas de 9mm, .45 e .50 | 3 |
| Rifle Training | 10% mais dano com armas de 5.56, 7.62 e .308 | 3 |
| Shotgun Training | 10% mais dano com armas de 12 gauge | 3 |
| Supply Cache | começa com mais 5 bandagens e 1 kit de saúde (até o que a mochila leva) | 3 |
| Grenadier | começa com mais 1 granada de fragmentação | 3 |
| Regeneration | cura 0,6 de vida por segundo | 3 |
| Vampirism | cura 10% do dano causado a inimigos | 3 |
| Frostbite | o acerto deixa o inimigo lento por 0,6 s (mais 0,4 s no nível 2) | 2 |
| Incendiary Rounds | o acerto queima: 4 de dano por segundo por 3 s por nível, ignora colete | 2 |
| Bloodlust | o abate cura 25 de vida e dá 2 s de pressa | 2 |
| Death Blast | o abate faz uma explosão pequena onde o inimigo caiu | 1 |
| Second Wind | 1 vez por rodada, se um golpe deixa a vida abaixo de 25, cura 35 | 2 |

Para criar um augment: uma entrada em `AugmentCatalog` e os números em `AugmentValues` (o mesmo `id`),
e o efeito em `augmentEffects.ts`. O teste confere que o catálogo e os números batem.

Limites: não há vida máxima maior (a vida do `Player` é limitada a 100 e a tela só conhece 100); o
fogo não tem sprite; no 2v2 o abate conta quando o inimigo é derrubado.
## Bots

O anfitrião pode encher vagas dos times com bots (F3 do `ROADMAP.md`). Decisões em
`docs/decisions/0009-bots.md`.

**No lobby** (só o anfitrião, só antes de começar): cada time com vaga livre mostra **+ bot**; o
bot entra na hora, já "pronto", e tem **✕** para sair. Um seletor **Bots** escolhe o nível dos
próximos bots (Easy, Normal, Hard). Bots ocupam vagas como qualquer jogador: contam no time, o
modo exige os mesmos times cheios, renascem nos modos com renascimento, fazem abates que valem
para o time e aparecem no placar e no feed de abates. Os bots não ocupam um lugar de espectador e
não usam rede.

**Provisório** (decisão do usuário ainda em aberto): no máximo **8 bots por sala** e os **3 níveis**,
padrão **Normal**. Tudo isso está em `client/src/arena/arenaBots.ts` (`ARENA_MAX_BOTS`,
`ArenaBotLevels`, `BotSkills`, `ARENA_DEFAULT_BOT_LEVEL`) e é só trocar ali.

**Como funciona** (código em `client/src/arena/host/bots/`, no worker do anfitrião):

- **Jogador sem cliente.** Um bot é um `Player` normal com um `BotClient` (um `Client` que
  descarta toda mensagem e tem o socket "fechado", então o jogo nem monta o pacote de rede dele).
  O `Player` compartilhado não muda. O bot joga mandando para `Player.handleInput` o mesmo
  `InputMsg` que um cliente mandaria, então vale tudo o que vale para um jogador (velocidade,
  recarga, cura, proteção ao nascer).
- **`BotManager`** (`botManager.ts`) é a API de quem controla os bots: `add`, `remove`, `sleep`,
  `wake`, `count(tipo)`, e mede o próprio custo (`updateMs`, `thinks`). `ArenaGame.bots` o
  expõe. Cada bot decide a cada `BOT_THINK_INTERVAL` (0,1 s), cada um em um momento diferente
  (revezam entre os ticks); entre duas decisões o jogo move o bot com a última entrada.
  Bot dormindo não pensa e fica parado.
- **Navegação** (`botNav.ts`). Uma grade de ocupação de 2 unidades feita uma vez por rodada a
  partir dos obstáculos que bloqueiam (`map.obstacles`), com o raio do jogador somado, mais uma
  grade fina de 0,5 para saber se uma linha reta é andável. A\* de 8 direções sem cortar quina e
  suavização do caminho. Se o bot para de andar, refaz o caminho e dá um empurrão para o lado.
- **Percepção** (`botPerception.ts`). Vê o inimigo mais próximo dentro do alcance da luneta (mínimo
  28) sem obstáculo que pare bala no meio (a mesma regra da bala). Lembra onde viu o inimigo
  por alguns segundos. Procura cura ou munição no chão perto quando precisa.
- **Mira e tiro** (`botBrain.ts`). Mira no alvo com antecipação do movimento e um erro de ângulo
  sorteado a cada decisão. Só atira depois do tempo de reação. Escolhe entre as duas armas pela
  distância e pela munição, recarrega quando ninguém está por perto e troca de arma ou usa a
  faca quando a munição acaba. Um bot com `meleeOnly` só usa a arma branca.
- **Estados**: `patrol` (anda para onde acha que há inimigos, pega item que precisa, volta para
  dentro do gás), `chase` (vai ao último ponto onde viu o inimigo), `attack` (mira, atira e anda
  de lado ou chega perto conforme a arma), `flee` (corre para longe e para trás de obstáculo quando
  a vida está baixa) e `heal` (usa bandagem ou kit de saúde quando ninguém está atirando).
- **Dificuldade** (`BotSkills`): erro de mira (desvio padrão em graus), tempo de reação, agressividade
  (quanto procura o inimigo e se arrisca), antecipação do alvo, vida para fugir e vida para curar.

Fora do que existe hoje, e que as campanhas pedem (`docs/design/m5-campaigns.md`): vida máxima e
multiplicadores de dano e de velocidade por bot (precisam de campos no `Player` compartilhado),
bots em um time além de `teamCount` sem lotar o grupo, reanimar companheiros, usar granadas e
reconstruir a grade quando um obstáculo é destruído. `BotProfile` (`arenaBots.ts`) é o lugar dos
campos de um tipo de bot.

**Medidas** (motor do jogo, Node, `tests/src/arenaBots.test.ts` e um script de 30 s de partida):
veja a nota `0009-bots.md`.

## Mapas

Os mapas da arena ficam em `shared/defs/maps/` (um `MapDef` cada, registrado em `mapDefs.ts`). O mapa
`arena` é gerado ao acaso, como sempre foi. Os outros são **feitos à mão**: o `MapDef` traz
`mapGen.layout`, a lista de objetos fixos, e o gerador só completa o que sobra.

```ts
// MapDef.mapGen.layout (opcional; sem ele o gerador roda como antes)
layout: [
    { type: "mansion_structure_01", pos: { x: -22, y: -34 }, ori: 0 }, // pos: unidades a partir do centro
    { type: "crate_02", pos: { x: -34, y: -3 } },                     // ori (0 a 3), layer (0 chão, 1
]                                                                      // subterrâneo) e scale são opcionais
```

- `GameMap.generateObjects` coloca o `layout` antes de `fixedSpawns` e `densitySpawns`, então o
  enchimento sorteado desvia dos objetos fixos. `ori` e `scale` sem valor valem 0 e 1 (nunca sorteados),
  para o mapa ser o mesmo em toda partida. Vale qualquer objeto de `mapObjects` (prédio, estrutura,
  obstáculo, decalque).
- `shared/defs/maps/layoutHelpers.ts`: `withRotations(itens, [0, 2])` escreve metade do mapa e gira a
  cópia em volta do centro (corrigindo o `ori`), então a simetria não depende do olho.
- `client/src/arena/arenaMaps.ts` (`ArenaMaps`) guarda o que a arena sabe de cada mapa: o nome no lobby e
  os **pontos de nascimento** (`spawns`, a partir do centro, com `team` ou sem time). Sem pontos (o `arena`),
  `ArenaGame` espalha os times em volta do centro e renasce em qualquer ponto livre, como antes.
- **Nascimento** num mapa com pontos: cada jogador começa num ponto livre do seu time (depois nos pontos
  sem time, depois nos outros), o mais longe dos inimigos. Um ponto ocupado por uma árvore ou caixa do
  enchimento usa o lugar livre mais perto (até 4 unidades, `freeSpotNear`). **Renascimento**: o ponto livre
  mais longe do inimigo vivo mais próximo, entre os do time e os sem time; se ele ficar a menos de
  `minSpawnRad` (25), vale qualquer ponto do mapa. Nunca na camada 1.
- **Escolha no lobby**: `ArenaLobbyState.map`. Só o anfitrião escolhe (`ArenaHostSession.setMap`, só entre
  os `rules.maps` do modo, só no lobby); os convidados veem o mapa escolhido, com os botões desligados.
  Trocar de modo para um que não aceita o mapa volta ao primeiro mapa do modo. O mapa vai ao worker em
  `startRound.map`; um mapa que o modo não aceita cai no primeiro.
- Tamanho: o que o tick aguenta, até 200 de lado (medido em cada mapa, veja as notas em `docs/decisions/`).
  Mapas não quadrados funcionam (o `rua_sem_saida` tem 150x130 jogáveis); `scale.small = scale.large`
  nos mapas novos, então o tamanho não muda com o time.

| Mapa | Tamanho jogável | Modos | Subterrâneo | Segredos |
|---|---|---|---|---|
| `arena` | 112 (140 no 3v3) | todos, menos a história | não | não |
| `rua_sem_saida` (Rua Sem Saída, inspirada em Nuketown, Call of Duty) | 150x130 | Deathmatch, Team Deathmatch, Gungame | porões das 2 mansões e 2 bunkers `bunker_structure_03` (uma escada para baixo em cada) | nenhum nesta leva (decisão 0010: só os que o jogo já tem) |
| `patio_quadrado` (Pátio Quadrado, inspirado em Shipment, Call of Duty) | 100x100 | 1v1, 2v2, 1v1v1, Deathmatch, Gungame | não (de propósito) | não |
| `story` (Supply Run, montado pelo `StoryGame`) | veja [STORY.md](STORY.md) | Story | não | não |

O Pátio Quadrado tem simetria de um quarto de volta (a planta é um lado escrito uma vez e girado 4 vezes,
mais uma caixa no centro), nada sorteado, 4 cantos de nascimento com 2 pontos cada (os times de 2 usam os
2 pontos do seu canto). Team Deathmatch e o 3v3 seguem só com o `arena`.

Os mapas novos usam praia de 12 e borda de grama de 12 (a mesma área jogável do `arena`): com 18 e 6 o
contorno da grama sai do contorno da praia em quase toda semente e o cliente desenha a ilha toda como areia
(o teste `The grass stays inside the beach` confere 200 sementes por mapa).

Para rever um mapa sem rodar o jogo: `pnpm exec tsx scripts/arena-map-svg.ts [<id>] [--free]` escreve a
planta em `docs/maps/<id>.svg` (chão e subterrâneo, grade de 10 unidades a partir do centro, pontos de
nascimento numerados; `--free` mostra em vermelho onde um jogador cabe). Para andar no mapa sozinho, só em
desenvolvimento: `http://localhost:3000/?arenaMap=<id>&bots=N` cria uma sala de treino (modo `training`,
que não aparece no lobby: renasce em 3 s, sem placar, sem vitória) com N bots. O teste
`tests/src/arenaMaps.test.ts` confere, por mapa, que os objetos do `layout` existem e estão dentro do mapa,
que prédios e obstáculos não se sobrepõem, que cada ponto de nascimento está livre e que todos se ligam por
caminho; `tests/src/arena.test.ts` confere o nascimento, o renascimento e as escadas.

## Rodando localmente

```sh
pnpm install
# survev-config.hjson na raiz, sem banco de dados:
#   { database: { enabled: false } }
pnpm dev:api      # servidor de API + sinalização da arena (porta 8000)
pnpm dev:client   # cliente (porta 3000)
```

O servidor de jogo dedicado (`pnpm dev:game`) não é necessário para a arena.

Para testar sozinho, abra duas abas: uma cria a sala e a outra entra com o código.

## Conectividade (STUN/TURN)

Por padrão é usado o STUN público `stun:stun.l.google.com:19302`, que resolve a maioria das
redes domésticas. Atrás de NATs simétricos ou redes corporativas, a conexão direta pode falhar
("P2P connection failed"). Nesse caso é preciso um servidor TURN. Para configurar outros
servidores ICE sem recompilar, rode no console do navegador:

```js
localStorage.setItem("survev_arena_ice_servers", JSON.stringify([
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "turn:seu-servidor:3478", username: "user", credential: "pass" },
]));
```

## Hospedagem em casa

O link de convite usa `arenaPublicUrl`. Para quem hospeda em casa, duas opções de
`survev-config.hjson` (ambas desligadas por padrão; detalhes em `HOSTING.md`):

- `arenaAutoPublicUrl: { enabled: true }`: a API descobre o IP público sozinha a cada 5 minutos
  (primeiro o roteador por UPnP, se `arenaUpnp` estiver ligado, depois serviços como `api.ipify.org`)
  e passa a usar o IP novo no link de convite, sem reiniciar. Se `arenaPublicUrl` estiver preenchido,
  ele vence e nada é consultado. Se a consulta falhar, vale o último endereço.
- `arenaUpnp: { enabled: true }`: a API abre a porta (`externalPort`, 3000) no roteador por UPnP,
  renova o mapeamento na metade do prazo (12 h por padrão) e o remove ao encerrar.

O endereço é lido quando a página carrega; depois de uma troca de IP, recarregue a página. O código
está em `server/src/api/publicUrl.ts` e `server/src/api/upnp.ts`, sem dependência nova.

## Produção
O `nginx.conf` do repositório já encaminha o WebSocket `/arena_signal` para o servidor de API,
como faz com `/team_v2`.

## Limitações conhecidas

- O anfitrião tem a autoridade (e latência zero). Se ele sair, a partida acaba para todos.
- Não há migração de anfitrião nem reconexão no meio de uma rodada. Quem cair volta na próxima
  rodada, se ainda estiver na sala.
- As partidas de arena não salvam estatísticas no banco de dados.
