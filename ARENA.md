# Modo Arena (1v1 · 2v2 · 3v3 · 1v1v1, peer to peer)

Partidas curtas por rodadas em mapas pequenos. Quem cria a sala hospeda a partida no próprio
navegador; os outros jogadores conectam direto nele via WebRTC. O servidor só é usado para os
jogadores se encontrarem (código da sala) e trocarem os dados de conexão.

## Como jogar

1. No menu principal, clique em **Arena 1v1 · 2v2 · 3v3 · 1v1v1**.
2. Escolha o kit e o modo e clique em **Create room**. Compartilhe o código de 5 letras.
3. Os amigos clicam em **Arena**, digitam o código e clicam em **Join room**, depois em **Ready**.
4. Com todos os times completos e todos prontos, o anfitrião clica em **Start match**.

Modos:

- **1v1, 2v2 e 3v3**: dois times (azul e vermelho).
- **1v1v1**: free for all com 3 jogadores (azul, vermelho e verde), cada um por si. Vence a rodada
  quem ficar vivo por último.

Regras:

- Os times nascem espalhados por igual ao redor do centro do mapa: lados opostos com 2 times,
  a 120° um do outro no 1v1v1 (o ângulo muda a cada rodada).
- Cada jogador recebe o kit escolhido (armas, colete, capacete, mochila, cura e granadas).
- A rodada começa quando todos conectam, com 3 segundos de contagem em que ninguém se move.
- O gás fecha rápido (a rodada dura no máximo ~1:30).
- A rodada termina quando só sobra um time vivo (nos modos em equipe, jogadores derrubados podem
  ser reanimados, como no modo normal). Se todos morrerem juntos, é empate.
- Vence a partida quem ganhar 3 rodadas. Entre as rodadas há 6 segundos de intervalo.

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
  sem rios, prédios nem aviões, e define estágios de gás próprios (`gameConfig.gasStages`).
- **Sinalização**: `server/src/arenaSignal.ts`, uma rota WebSocket `/arena_signal` no servidor de
  API que só repassa oferta, resposta e candidatos ICE dentro da sala. Nenhum tráfego de jogo
  passa por ela.
- **Código do servidor no navegador**: `client/vite-plugins/arenaHostPlugin.ts` troca
  `server/src/config.ts` (que usa `fs`) por `client/src/arena/host/serverConfig.ts`. O
  `node:util` usa o alias `nodeUtilShim.ts` definido em `vite.config.mts`.

Ganchos adicionados ao jogo base (sem mudar o comportamento dos modos normais):

- `Game.onPlayerJoined(player, joinData)`, chamado depois que o jogador entra e recebe o loadout.
- `JoinTokenData.arenaSlot`.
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
    mapName: MapDefKey; // mapa; o tamanho segue teamSize (3 ou mais = mapa grande)
    gas: boolean; // o gás começa a fechar quando a rodada começa
    roundsToWin: number; // placar da partida: rodadas para vencer
    respawn: { type: "none" } | { type: "timed"; delay: number }; // renascimento (veja abaixo)
    loadout(player, arenaPlayer): void; // o que o jogador recebe ao entrar na rodada
    victory(round: ArenaRoundView): ArenaRoundResult | undefined; // time vencedor, -1 empate
}

interface ArenaRoundView {
    aliveTeams: ArenaTeam[]; // times com alguém vivo
    kills: number[]; // abates contra outros times, por time
    elapsed: number; // segundos desde o começo da rodada
}
```

Os modos atuais (`ArenaModeRules`) usam `giveArenaKit` (o kit escolhido) como loadout e
`eliminationVictory` (vence o último time vivo, empate se todos morrem juntos) como vitória, com
gás ligado, mapa `arena`, renascimento `none` e 3 rodadas para vencer a partida.

Como criar um modo:

1. Declare um `ArenaRules`, normalmente copiando o de um modo atual e trocando só o que muda
   (`{ ...getArenaRules("2v2"), id: "meu-modo", victory: ... }`).
2. Para ele aparecer no lobby, inclua o id em `ArenaMode` / `ArenaModes` (`arenaTypes.ts`) com
   seu tamanho de time, e a entrada em `ArenaModeRules`.

Limites e ganchos deixados para os próximos itens:

- `victory` só é chamada quando um jogador morre ou sai. Uma vitória por tempo (deathmatch, M1)
  precisa também de uma chamada em `ArenaGame.update`; `ArenaRoundView.elapsed` já existe para isso.
- O renascimento só tem o tempo de espera. Proteção ao nascer, abates para vencer, gás e o
  ponto de nascimento por time ficam para o modo que usar (M1), nas regras dele.
- O placar da partida é por rodadas (`roundsToWin`). Placares por abates ficam na regra `victory`
  (via `kills`) e, para mostrar na tela, no estado do lobby (`ArenaLobbyState.score`).
- A troca de kit (tecla K) continua valendo na próxima rodada: o `loadout` roda quando o jogador
  entra na rodada e lê o kit de `ArenaRoundPlayer.kit`. Em modo com renascimento, a troca também
  vale no próximo renascimento (o anfitrião avisa o worker, `ToWorkerMsg` `setKit`).

### Renascimento (`respawn: { type: "timed", delay }`)

Com `respawn` diferente de `none`, quem morre volta a jogar na mesma partida, `delay` segundos
depois, **no mesmo objeto `Player` do servidor**, sem reconectar. Nenhum modo do lobby usa isso
ainda: o `ArenaGame` só reage à regra, e os modos novos (M1, M2) a ligam.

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

## Produção

O `nginx.conf` do repositório já encaminha o WebSocket `/arena_signal` para o servidor de API,
como faz com `/team_v2`.

## Limitações conhecidas

- O anfitrião tem a autoridade (e latência zero). Se ele sair, a partida acaba para todos.
- Não há migração de anfitrião nem reconexão no meio de uma rodada. Quem cair volta na próxima
  rodada, se ainda estiver na sala.
- As partidas de arena não salvam estatísticas no banco de dados.
