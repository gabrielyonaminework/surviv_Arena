# M5. Campanhas estilo Left 4 Dead: desenho

- Situação: **proposta, aguardando aprovação**. Uma fatia jogável já existe por outro caminho: o modo
  história do Gabriel (`STORY.md`, missão "Supply Run"). A seção "Relação com o M5" do `STORY.md`
  diz o que ela cobre deste desenho e o que falta.
- Item do roadmap: M5 em `ROADMAP.md`. Depende de F1 (feito), F2 (feito), F3 (bots, em andamento).
- Como ler: as seções 1 a 9 descrevem a proposta. A seção 10 lista o que **só o usuário decide**;
  cada linha traz a recomendação, mas nada vale até a pessoa responder. Depois da resposta, as
  decisões viram uma nota em `docs/decisions/` (próximo número livre) e o `ROADMAP.md` é atualizado.
- Todo número de jogo aqui (vida, velocidade, tempos, tamanhos) é **valor inicial para afinar no
  playtest**. Os números do código (100 ticks por segundo, vida 100, velocidade 12, zoom das
  miras) foram lidos do repositório.

## Resumo em uma página

| Peça | Proposta |
|---|---|
| Partida | 1 a 4 jogadores atravessam **um mapa em linha reta** (cerca de 15 min) contra bots, até um final com defesa e fuga |
| Mapa | Faixa larga e baixa (cerca de 920 x 170), **estruturas-chave posicionadas à mão** e o resto preenchido pelo gerador atual |
| Inimigos | Comum e rápido (corpo a corpo, baratos), tanque (muita vida), 1 a 2 especiais depois |
| Diretor | Ritmo calma, tensão, pico, relaxamento. Nasce fora da visão. Teto de bots vivos pelo tick medido |
| Objetivos | Um tipo só de base: **zona** (chegar, ou ficar N s). Dá "ir até", "defender" e "ativar" |
| Salvamento | Checkpoint (sala segura) cura e reabastece. Quem morre volta ao chegar no próximo checkpoint |
| Derrota | Todo o grupo morto. O grupo tem 2 retentativas no último checkpoint |
| Entrega | 9 PRs pequenos. O primeiro já é jogável: andar até a chegada, sem bots |

## 1. Experiência

Uma partida, do começo ao fim:

| Etapa | O que acontece | Tempo alvo |
|---|---|---|
| Sala | O anfitrião escolhe "Campanha" no lobby. 1 a 4 jogadores entram e clicam Ready | 1 a 2 min |
| Largada | Todos nascem na sala segura inicial, com o kit básico. Contagem de 3 s (a de hoje) | 1 min |
| Trecho 1 a 3 | Andar, achar itens, enfrentar hordas curtas, chegar ao próximo checkpoint | 3 a 4 min cada |
| Trecho final | Ativar o gerador, defender a zona por 90 s com ondas e um tanque, correr até o ponto de fuga | 3 a 4 min |
| Fim | Tela VICTORY ou DEFEAT com tempo, abates e quedas de cada jogador | 30 s |

- **Duração alvo do mapa 1: cerca de 15 minutos** (4 trechos mais o final). O v0 (seção 9) dura
  uns 3 minutos, só para provar o fluxo.
- Uma partida é **uma rodada só** (`roundsToWin: 1`), como o Deathmatch. Não há rodadas nem placar de
  partida; o "placar" é o progresso (trecho atual, objetivo, retentativas restantes).
- O grupo é um único time. Os bots são um time à parte, que não aparece no lobby.
- Jogadores caem, são levantados, morrem e voltam (seção 6). Espectadores continuam permitidos
  (até 4, como hoje) e seguem um jogador vivo.
- Sem gás. A pressão vem dos bots e do objetivo, não do círculo.

Atenção: hoje **não existe reconexão no meio da rodada** (`ARENA.md`, limitações). Numa partida de
15 min, quem cai da rede sai de vez. Isso dói mais aqui do que nos modos de 8 min. A proposta é
aceitar no v1 e avisar na sala (ver decisão D12).

## 2. Mapas

### O que o motor faz hoje

- `GameMap` (`server/src/game/map.ts`) monta o mapa quando o `Game` nasce. O tamanho vem de
  `mapGen.map` (`baseWidth`, `baseHeight`, `scale.small` ou `scale.large`, `extension`). A escala
  grande vale quando o modo de times é Squad (3 ou mais por time), que é o caso da campanha.
- Os objetos vêm de `fixedSpawns` (quantidade fixa, posição sorteada), `densitySpawns` (por área),
  `customSpawnRules.locationSpawns` (tipo, posição em fração do mapa e raio, **sorteado dentro do
  raio**) e `randomSpawns`.
- O mapa `arena` (`shared/defs/maps/arenaDefs.ts`) já é um `MapDef` enxuto: herda `Main`, zera rios,
  prédios e aviões, e define `gasStages` próprio. É o molde para um mapa de campanha.
- O servidor manda ao cliente só a semente, o tamanho e os rios. Os objetos chegam pelo fluxo
  normal de objetos do jogo. Por isso uma posição fixa escolhida no servidor aparece certa no cliente.
- `genAuto(tipo, pos, camada, orientação)` já cria prédio, estrutura, obstáculo, decalque e
  `loot_spawner` numa posição exata. Falta só uma lista de posições que o gerador leia.
- Já existem prédios e estruturas prontos para salas seguras e pontos de parada (`warehouse_01`,
  `warehouse_02`, `container_01` a `06`, `shack_*`, `house_red_*`, `barn_*`, `bunker_*`) e
  `loot_spawner` por camada de loot (`loot_tier_*`).

### Como fazer um mapa em linha reta

Ideia central: **o mapa é uma faixa larga e baixa**. As bordas do mundo (praia e água, `shoreInset`
e `grassInset`) já fecham os lados, então o corredor existe sem objeto novo.

| Item | Valor inicial |
|---|---|
| Tamanho | `baseWidth` 700, `baseHeight` 100, escala grande 1,25, `extension` 48: cerca de **923 x 173** |
| Largura jogável | cerca de 130 (173 menos praia e grama dos dois lados) |
| Comprimento por trecho | cerca de 180 a 200, com 4 trechos mais sala inicial e final |
| Rios, lagos, aviões, gás | desligados (como no `arena`) |

Geração, em três opções:

| Opção | Como | Vantagem | Custo |
|---|---|---|---|
| A. Só gerado | `locationSpawns` com posição em fração do mapa e raio pequeno | Zero mudança no motor | O raio sorteia a posição e a rotação: sem controle de portas, sem garantia de passagem. Difícil de testar |
| B. Híbrido (**recomendado**) | Novo campo opcional `mapGen.layout`: lista `{ tipo, pos, ori, camada }` lida por `generateObjects` com `genAuto`, antes dos `densitySpawns` | Sala inicial, checkpoints, gargalos e chegada sempre no mesmo lugar. Cobertura e loot de preenchimento seguem aleatórios | Mudança pequena (em torno de 20 linhas) no `map.ts`, que é código do jogo base |
| C. Tudo à mão | Lista completa de objetos | Controle total | Muito trabalho, e o mapa fica sempre igual |

Recomendação: **B**. A semente continua aleatória, então o preenchimento muda a cada partida e o
esqueleto (onde estão as salas seguras, o gerador, a chegada) é fixo e testável.

Pontos do mapa (todos entram em `CampaignDef`, uma estrutura de dados, não em código):

| Ponto | O que é | Peça do motor |
|---|---|---|
| Início | Sala segura com porta, kit e itens | Prédio do `layout` mais uma zona |
| Trecho | Faixa entre dois checkpoints, com cobertura, loot e emboscadas | `layout` mais `densitySpawns` mais `loot_spawner` |
| Gargalo | Prédio, contêineres ou rochas que estreitam a passagem. Só dá para passar por dentro ou por uma fresta | Obstáculos do `layout` |
| Checkpoint | Sala segura com cura, munição e ponto de volta dos mortos | Prédio mais zona (seção 6) |
| Chegada | Zona de fuga no fim da faixa | Zona de objetivo |

Notas e riscos do mapa:

- O terreno do cliente é gerado por `generateTerrain(width, height, ...)`. As funções aceitam
  largura e altura separadas, mas **todos os mapas atuais são quadrados**. Verificar no v0 se o
  minimapa, o terreno e a grade do servidor funcionam com 923 x 173 (é o primeiro risco do v0).
- Portas fecham e abrem (o jogo base já tem `scheduleUnlocks` para destrancar). Trancar a porta de
  uma sala segura depois que o grupo entra é desejável, mas **fica fora do v1**.
- Objetos do mapa custam memória e rede por jogador. Um mapa de 923 x 173 tem cerca de 27% da área do
  mapa normal em modo Squad (768 x 768), então o custo de objetos é menor.

### Quantos mapas na v1

**Um mapa completo** (4 trechos mais final, uns 15 min). O segundo mapa só depois que o primeiro
estiver jogável e afinado, para o formato (zona, checkpoint, diretor) ser validado antes de
repetir. Cada mapa é um `MapDef` novo registrado em `mapDefs.ts` (`campaign_01`, ...) com seu
`CampaignDef`.

## 3. Inimigos

Bots são `Player` sem `Client`, vindos do F3. A tabela diz o que cada tipo precisa. Os valores são
iniciais.

| Tipo | Papel | Vida | Velocidade (jogador = 12) | Ataque | O que exige do F3 |
|---|---|---|---|---|---|
| Comum | Massa da horda | 1 a 2 tiros de rifle | 9 | Corpo a corpo, dano baixo, ritmo de 0,6 s | Perceber o jogador mais próximo, andar até ele desviando de obstáculo, atacar de perto |
| Rápido | Pressão e flanco | Metade do comum | 13 (mais rápido que o jogador) | Corpo a corpo, dano baixo | O mesmo do comum, mais multiplicador de velocidade e movimento em curva (não em linha reta) |
| Tanque | Evento de pico | Muita (ver nota) | 8 | Golpe pesado com aviso (0,8 s), derruba | Estado de preparar o golpe, tamanho maior, vida própria, barra de vida visível |
| Especial 1: Explosivo | Obriga a mudar de posição | Baixa | 10 | Explode ao morrer ou ao encostar | Estado de "ir até o alvo e detonar", usa `Explosion` do jogo base |
| Especial 2: Atirador | Pressão à distância | Média | 6 | Tiro com laser de aviso | Mira com erro ajustável, estado de manter distância, `weaponManager` (já previsto no F3) |

Notas:

- **Comum e rápido são corpo a corpo de propósito.** Sem tiro não há projéteis para simular nem
  enviar pela rede, e o F3 só precisa de andar e bater. É o que deixa 20 bots vivos caber no tick.
- **Vida do tanque:** `Player.health` é limitada a `GameConfig.player.health` (100) no setter
  (`server/src/game/objects/player.ts`). O tanque precisa de uma vida máxima própria ou de um
  multiplicador de dano recebido (por exemplo 0,1). É peça nova no `Player`, compartilhada com o
  jogo base; o F3 deve prever esse campo.
- **Dano dos bots:** o dano hoje vem da definição da arma. Corpo a corpo de bot pede um
  multiplicador por tipo (também no F3).
- **Visual:** reaproveitar roupas já existentes para distinguir os tipos, sem arte nova. O tamanho
  maior do tanque usa `Player.scale`.
- Especiais ficam para depois da v0 a v4 (seção 9). A ordem proposta é Explosivo, depois Atirador.
  "Bruxa" (parada até ser incomodada) é a candidata seguinte, porque custa quase zero de IA.
- Os tipos são dados (`BotKind`: vida, velocidade, escala, dano, comportamento), não código novo
  por tipo.

## 4. Diretor de hordas

O diretor roda **no anfitrião**, dentro do `ArenaGame`, uma vez por tick (barato: contas simples).
Ele decide quando e onde nascem bots. Não decide como eles agem: isso é do F3.

### Ritmo

| Fase | Quando | O que faz | Duração inicial |
|---|---|---|---|
| Calma | Depois de um pico e ao entrar numa sala segura | Não nasce nada | 20 a 40 s |
| Tensão | A calma acabou | Nascem poucos bots por vez (3 a 5) | até a intensidade passar do limite, ou 60 s |
| Pico | Um evento, ou o tempo de tensão acabou | Horda de uma vez, mais um especial ou tanque (só em picos marcados) | até limpar a maioria |
| Relaxamento | O grupo está em perigo (intensidade alta) | Não nasce nada até a intensidade cair | enquanto durar |

Intensidade: um número de 0 a 1 por jogador. Sobe com dano recebido e com bots perto. Desce com o
tempo. Isso é a ideia do diretor do Left 4 Dead, em versão pequena. O diretor usa o **maior valor
do grupo**.

### Onde os bots nascem

- Em um anel ao redor do centro do grupo, **sempre fora da visão**. O maior zoom de mira nos kits
  atuais é 4x (raio 48; o limite do jogo é 15x = 104, não usado). Como a tela é larga e vê mais nas
  pontas, a distância mínima inicial é **70** de qualquer jogador vivo. Máximo 120.
- Só em ponto onde um jogador poderia ficar de pé: o mesmo teste do renascimento (`map.canPlayerSpawn`,
  sem obstáculo nem água), já usado em `_getRespawnPos`.
- Nunca dentro de uma sala segura nem a menos de 30 de um checkpoint ativo.
- Preferência: 60% à frente do grupo (rumo à chegada), 40% atrás.
- **Emboscadas fixas** (por trecho, no `CampaignDef`): grupos de bots **dormindo** em pontos
  marcados, que acordam quando um jogador chega perto. Bot dormindo não pensa, não custa tick. É a
  base do v0 e do v1 antes do diretor completo.
- Bots que ficaram **mais de 150 para trás** do último jogador somem em silêncio e voltam a contar
  no orçamento do diretor (nascem de novo à frente).

### Escala por número de jogadores

| Jogadores | Vivos ao mesmo tempo (comum e rápido) | Horda de pico | Tanque (vida efetiva em tiros de rifle) |
|---|---|---|---|
| 1 | 8 | 10 | 25 |
| 2 | 12 | 14 | 35 |
| 3 | 16 | 20 | 45 |
| 4 | 20 | 26 | 55 |

### Limite de bots vivos e custo no tick

- O orçamento é de **10 ms por tick** (o anfitrião roda a 100 ticks por segundo e manda estado
  a 33 por segundo, valores de `configDefaults.ts`). Hoje o tick de uma partida de arena é medido e
  mostrado no HUD do anfitrião (`perf.tickMs`, `maxTickMs`) e em `arenaNetStats()`.
- **Ainda não há medida com bots.** O F3 deve medir 1, 5 e 20 bots (já está nos critérios dele). O
  teto da tabela acima só vale se a medição couber.
- Regra proposta: `maxVivos = min(tabela, teto medido)`. Em campo: se a média de `tickMs` passar de
  **5 ms** (metade do orçamento) por 4 s seguidos, o diretor **para de criar** bots e o pico espera.
  Se passar de 8 ms, ele também remove os bots mais distantes.
- Teto inicial de segurança até a medição: **24 vivos no total** (4 jogadores).
- Economia a exigir do F3 (só o diretor não basta): a IA pensa a cada 5 a 10 ticks (revezando entre
  bots, não todos no mesmo tick), e o movimento se aplica a cada tick.

## 5. Objetivos e eventos

### Sistema mínimo

Um tipo só de base, a **zona**: círculo (posição e raio) mais uma condição mais um tempo.

| Objetivo | Zona | Condição | Efeito ao cumprir |
|---|---|---|---|
| Ir até X | no ponto | pelo menos 1 (ou todos) vivo dentro | próximo objetivo, checkpoint |
| Defender Y por N s | em volta do alvo | pelo menos 1 vivo dentro durante N s | próximo objetivo |
| Ativar Z | no gerador | pelo menos 1 vivo dentro por T s (barra de progresso) | próximo objetivo e, se tiver, dispara uma horda |

"Ativar" por **ficar na zona**, e não por apertar uma tecla de interação, é a escolha para a v1: não
mexe na entrada do jogo nem no protocolo. Interação com botão (usando o mecanismo de `puzzle`/porta
que o jogo já tem) fica para depois, se o jogo pedir.

Estrutura de dados (rascunho, em TypeScript, num `CampaignDef` por mapa):

```ts
interface ObjectiveDef {
    id: string;
    text: string;                    // mostrado no HUD
    zone: { pos: Vec2; rad: number };
    mode: "reach" | "hold";
    seconds?: number;                // só em "hold"
    who: "any" | "all";              // vivos dentro da zona
    onStart?: DirectorEvent[];       // por exemplo: horda, tanque
    onDone?: DirectorEvent[];        // por exemplo: ativar checkpoint
}
```

- Os objetivos formam uma **lista em ordem**. Só o primeiro não cumprido está ativo.
- O estado (objetivo atual, tempo na zona, retentativas) fica no anfitrião e vai ao cliente na
  mensagem que já leva o placar (2 vezes por segundo, `ArenaScoreboard`, mensagem `score`), com
  campos novos ou uma mensagem `campaign` irmã.
- Marcação: o jogo já tem `MapIndicator` (`server/src/game/objects/mapIndicator.ts`), um marcador de
  minimapa que o servidor envia aos clientes. A zona ativa pode usar um tipo existente ou um novo na
  tabela de ícones (a conferir no PR 1), mais o texto no HUD do arena (`arenaUi.ts`).

### Eventos

Um evento é um pedido ao diretor, disparado por objetivo, por zona de gatilho ou por tempo:

| Evento | O que faz |
|---|---|
| `wave` | Horda de N bots comuns e rápidos agora |
| `special` | Um especial ou o tanque agora |
| `ambushWake` | Acorda um grupo dormindo |
| `calmFor(s)` | Força calma por s segundos |
| `checkpoint(id)` | Ativa o checkpoint |

### Evento final (proposta)

1. **Ativar** o gerador do cais (zona, 20 s dentro). Dispara onda grande.
2. **Defender** a zona por 90 s: ondas contínuas, um tanque aos 45 s.
3. **Fugir**: ao fim dos 90 s, abre-se a zona de embarque a cerca de 120 de distância. Chegar com
   pelo menos 1 vivo vence a campanha.

A "fuga" é só uma zona de chegada (sem veículo novo). Se quiserem uma cena (barco, helicóptero),
é custo de arte e de cliente que fica fora da v1.

## 6. Salvamento, reanimação e derrota

### Caído e levantado

O jogo base já tem tudo: com vida zerada o jogador **cai** (`Player.down`), sangra, e um colega a
`reviveRange` (5) o levanta em `reviveDuration` (8 s). Se todo o grupo cai (`Group.checkAllDowned`),
todos morrem de uma vez (`killAllDowned`). Isso fica como está.

- 8 s para levantar é longo com uma horda em cima. Mudar a duração é afinar um número de
  `GameConfig.player` (global, afeta o jogo base). Proposta: **não mexer no v1** e ver no playtest;
  o ajuste, se vier, entra por regra do modo.
- Colegas não se causam dano na arena (decidido no M1): **sem fogo amigo**.

### Quem morre de vez

Quem morre (sangrou até o fim, foi finalizado, ou todo o grupo caiu) vira espectador do grupo. O
`Player` é o mesmo (decisão 0001); o modo decide quando volta.

| Opção de volta | Como | Peça nova |
|---|---|---|
| A. Automático | Volta depois de N s no último checkpoint | Só um ponto de nascimento por regra |
| B. Armário de resgate (como no L4D) | Há um armário em cada trecho. Um vivo o abre (zona de 5 s) e o morto sai dele | Objeto marcado no mapa, zona de abertura, fila de mortos |
| C. No próximo checkpoint (**recomendado para v1**) | Todo morto volta, de uma vez, quando um vivo ativa o **próximo** checkpoint | Regra `respawn` nova e a lista de checkpoints |

Recomendação: **C na v1**, depois **B** como melhoria (a zona de abertura já existe, é só mais um
objetivo). C cria o L4D-feeling (quem está vivo carrega o grupo até o ponto seguro) sem objeto
interativo. A tem pouca tensão. A volta do jogador é com vida cheia, o **kit inicial** e 2 s de
proteção (`spawnProtection` já existente).

### Checkpoint (sala segura)

Ao ativar (primeiro jogador vivo entra na zona):

- Cura todos os vivos até a vida cheia e levanta os caídos.
- Reabastece munição das armas que o jogador tem (não dá arma nova).
- Traz de volta os mortos (opção C).
- Guarda o ponto como "último checkpoint" (volta de wipe e de retentativa).
- Calma obrigatória de 20 s.

### Derrota

Quando **não há mais nenhum vivo nem caído** que possa ser levantado, o grupo perdeu o trecho.

| Estado | Regra proposta |
|---|---|
| Wipe com retentativa | Volta ao último checkpoint, todos com kit inicial, diretor e emboscadas do trecho reiniciados. Contador de 2 retentativas no grupo |
| Sem retentativa | Derrota: tela DEFEAT com onde o grupo parou |
| Tempo | Sem limite de tempo para perder. Teto de 40 min só como segurança do anfitrião |

Retentativa exige que o diretor guarde os bots do trecho e os remova (e o loot do trecho volte ao
estado inicial). É por isso que a retentativa entra só no PR 3 (seção 9).

## 7. Itens e loot

- **Kit inicial fixo e básico** (proposta): pistola, corpo a corpo, 2 bandagens, 1 granada. Os 4 kits
  da arena (`ArenaKits`) são fortes demais para uma campanha em que achar arma é parte do jogo. A
  troca de kit (tecla K) fica desligada na campanha.
- **Loot no caminho** por trecho, colocado no `layout` com `loot_spawner` e tabelas próprias em
  `MapDef.lootTable` (o `arena` já herda o do `Main`):

| Trecho | Armas | Cura | Munição | Extras |
|---|---|---|---|---|
| Sala inicial | pistola e corpo a corpo | 2 bandagens | pouca | nenhum |
| 1 | submetralhadora, escopeta | bandagens | média | 1 granada |
| 2 | rifle, escopeta | kit de vida (`healthkit`) | média | colete |
| 3 | rifle melhor | `healthkit`, refrigerante | boa | granadas |
| Final | já está com tudo | `healthkit` no checkpoint | cache grande | capacete |

- **Cache em cada checkpoint**: munição e 1 item de cura. Em checkpoint o loot não é sorteado: é
  garantido (`layout`).
- Itens dos mortos caem no chão (já é assim). Quem volta recebe o kit inicial, não os itens do corpo.
- Munição é recurso: mapas com pouco loot de munição pedem mais corpo a corpo. Afinar no playtest.

## 8. Encaixe técnico

### O que cabe em `ArenaRules` (campos e variantes novos)

| Mudança | Onde | Observação |
|---|---|---|
| Modo `campaign` | `ArenaMode`, `ArenaModes`, rótulo, `ArenaModeTeamSize` (4), `ArenaModeTeamCount` (1), `arenaStartProblem` (1 a 4 jogadores) | O lobby usa esses mapas hoje |
| `mapName: "campaign_01"` | `MapDefKey` | `MapDef` novo em `shared/defs/maps/` |
| `gas: false`, `roundsToWin: 1`, `timeLimit` | já existem | Teto de 40 min |
| `loadout` | já existe | Função própria: kit inicial fixo |
| `spawnProtection: 2` | já existe | Vale a cada volta |
| `respawn` variante `{ type: "checkpoint" }` | `ArenaRespawn` | Hoje só há `none` e `timed`. A volta passa a ser disparada por checkpoint, não por tempo |
| `campaign?: CampaignDef` | `ArenaRules` | Dados: objetivos, checkpoints, emboscadas, parâmetros do diretor, retentativas |
| `victory` | já existe | `campaignVictory`: vitória quando o último objetivo cumpre, derrota no wipe sem retentativa |
| `ArenaRoundView` | campo novo | `objectives` e `retries`, para `victory` ler |

### O que precisa de peças novas

| Peça | O que é | Onde mora | Tamanho |
|---|---|---|---|
| `mapGen.layout` | lista de posições fixas lida pelo gerador | `shared/defs/mapDefs.ts` mais `server/src/game/map.ts` | pequeno, mexe no código do jogo base |
| Runner de campanha | objetivos, checkpoints, retentativa | `client/src/arena/host/campaign/` | médio |
| Diretor | ritmo, intensidade, orçamento, nascimento fora da visão | `client/src/arena/host/campaign/` | médio |
| API dos bots (do F3) | criar, remover, acordar, contar bots por tipo | F3 | **depende do F3** |
| Time dos bots | os bots são um time além do `teamCount`, sem grupo de 4 | `ArenaGame` | pequeno. Atenção: em modo Squad o jogo agrupa em times de até 4; bots não podem lotar um grupo (ver risco) |
| Vida e dano por tipo | vida máxima e multiplicadores no `Player` | `Player` (jogo base) | pequeno, o F3 deve prever |
| Mensagem de campanha | objetivo, tempo, retentativas, fase do diretor | `ArenaScoreboard` ou mensagem irmã no canal `ctl` | pequeno |
| HUD | texto do objetivo, barra de tempo, aviso de checkpoint | `arenaUi.ts` | pequeno |
| Marcação no minimapa | zona ativa como `MapIndicator` | servidor | pequeno |

O que **não** muda: protocolo binário do jogo, canal WebRTC dos jogadores, sinalização e as
regras dos modos atuais (os testes de 1v1 a Team Deathmatch devem continuar iguais).

### Riscos de desempenho P2P

| Risco | Por quê | Mitigação |
|---|---|---|
| Tick do anfitrião | Hordas pesam mais que 4 jogadores. O anfitrião faz física, IA e rede na mesma máquina, no navegador | Teto de vivos pela medição do F3; diretor cai para metade do ritmo se `tickMs` passar de 5 ms; IA revezada; bots dormindo não pensam |
| Banda de saída | Cada convidado recebe os bots que vê. Com 3 convidados, 20 bots à vista multiplicam o envio | Medir kB/s por jogador com `arenaNetStats()` no v0 a v4. Limitar horda visível por jogador (no diretor) |
| Canal confiável e ordenado | Um pacote perdido atrasa todos os seguintes (bloqueio de fila). Hordas mandam muito dado | Medir. Se aparecer, avaliar canal sem ordem para atualizações de estado (mudança grande, fora do v1) |
| Partida longa | 15 min contra 3 a 8, memória e coleta de lixo do worker podem crescer | Remover bots e projéteis ao sair do alcance. Teste de 15 min no PR 7 |
| Sem reconexão | Uma queda tira o jogador | Aceito na v1, aviso no lobby (D12) |
| Aba do anfitrião em segundo plano | O navegador reduz o tempo | O jogo já roda num Web Worker (mitigação existente) |
| Bots no modo Squad | `teamMode` Squad agrupa jogadores em grupos de até 4. Se os bots usarem o mesmo mecanismo, 20 bots viram 5 grupos | Bots sem grupo (ou um grupo só deles) e time à parte. Resolver junto com o F3 |
| Mapa não quadrado | Todos os mapas atuais são quadrados | Verificar no PR 1 (o primeiro PR é só andar, é onde isso aparece) |

## 9. Fatias de entrega

Cada linha é um PR pequeno, sempre com algo jogável. Os PRs 1 e 2 não dependem do F3.

| PR | Entrega | O que dá para jogar | Depende de |
|---|---|---|---|
| 1 | Modo `campaign` no lobby, `MapDef` curto (cerca de 400 x 170, 1 trecho), objetivo `reach` com HUD e marcação, vitória ao chegar | **Andar do início à chegada e ver VICTORY** (valida mapa não quadrado, lobby e HUD) | F2 |
| 2 | `mapGen.layout`, sala inicial e chegada fixas, loot de caminho, kit inicial fixo | Mapa com forma conhecida e itens no caminho | PR 1 |
| 3 | Bots comuns dormindo em emboscadas, derrota no wipe, 2 retentativas | Atravessar o mapa curto contra um grupo de comuns; perder e tentar de novo | F3 (bot que anda e bate) |
| 4 | Checkpoint (cura, munição, volta dos mortos, regra `respawn: checkpoint`) | Ser derrubado, morrer e voltar no ponto seguinte | PR 3 |
| 5 | Diretor v1: ritmo, nascimento fora da visão, escala por jogador, teto por tick, bot rápido | A horda reage ao grupo; hordas de pico | PR 3, medição do F3 |
| 6 | Objetivos `hold`, eventos (`wave`, `special`), tanque | Defender uma zona, ativar um gerador, enfrentar o tanque | PR 5 |
| 7 | **Mapa 1 completo**: 4 trechos mais evento final, loot por trecho, playtest de 15 min com 4 jogadores medindo tick e banda | Campanha inteira | PR 6 |
| 8 | Especial 1 (Explosivo), afinação, medição publicada em `ARENA.md` | Variedade de inimigos | PR 7 |
| 9 | Opcionais por decisão: especial 2 (Atirador), armário de resgate, 2º mapa, reconexão | Rejogabilidade | PR 8 |

Cada PR atualiza `ARENA.md` (seção Campanha) e `ROADMAP.md`. Toda decisão tomada vira nota em
`docs/decisions/`. Mudança em rede ou interface (PRs 1, 4, 6) pede teste de ponta a ponta com duas
páginas, como pede o `AGENTS.md`.

## 10. Decisões para o usuário

Nada aqui foi decidido. A coluna "Recomendação" é só a minha sugestão.

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| D1 | Tema dos inimigos | (a) estilo zumbi: todos corpo a corpo; (b) soldados armados; (c) mistura: comuns corpo a corpo, especiais armados | **(c)**. Corpo a corpo é barato no tick e na rede, e o armado entra como especial |
| D2 | Duração do mapa 1 | (a) 8 a 10 min; (b) cerca de 15 min; (c) 25 min ou mais | **(b)**. (a) é pouco tempo para o ritmo calma e pico aparecer; (c) multiplica o risco de queda sem reconexão |
| D3 | Número de jogadores | (a) 2 a 4; (b) 1 a 4 (solo para treino); (c) 2 a 4 e solo só em teste | **(b)**. A tabela de escala já cobre 1, e o v0 precisa jogar sozinho |
| D4 | Como fazer o mapa | (a) só gerado; (b) esqueleto fixo mais preenchimento gerado; (c) tudo à mão | **(b)**. Controle onde importa, variação no resto, mudança pequena no motor |
| D5 | Mapas na v1 | (a) 1; (b) 2; (c) 3 | **(a)** completo, e o 2º só depois de validar o formato |
| D6 | Equipamento inicial | (a) kit fixo básico mais loot no caminho; (b) kits da arena (4 opções); (c) o jogador escolhe entre 2 kits fracos | **(a)**. Achar arma é parte da graça e o loot por trecho cria progressão |
| D7 | Volta de quem morre | (a) automática no último checkpoint após N s; (b) armário de resgate no mapa; (c) todos voltam ao chegar no próximo checkpoint | **(c)** na v1, **(b)** depois. (c) é barata e já dá o peso de "carregar o grupo" |
| D8 | O que é derrota | (a) todos mortos = fim; (b) 2 retentativas no último checkpoint; (c) retentativas sem limite | **(b)**. Perder 12 min por um wipe no fim desmotiva, sem limite tira o risco |
| D9 | Dificuldade | (a) uma só (escala só por nº de jogadores); (b) 3 níveis; (c) uma só e níveis depois | **(c)**. O F3 também tem os níveis "em aberto"; decidir juntos depois |
| D10 | Fogo amigo | (a) desligado (como na arena); (b) ligado como no L4D | **(a)**. Já decidido no M1 para o jogo todo e evita derrubar o grupo por engano em horda |
| D11 | Limite de bots vivos | (a) fixo pela tabela; (b) tabela mais teto pelo tick medido; (c) fixo baixo (12) | **(b)**, com teto de 24 até o F3 medir. Só o anfitrião sabe o que aguenta |
| D12 | Queda de rede no meio da campanha | (a) fora da v1, aviso no lobby; (b) reconexão antes da campanha; (c) quem cai volta como espectador e entra no próximo checkpoint | **(a)** na v1 e **(c)** no PR 9. A reconexão completa é um item grande por si só |
| D13 | Evento final | (a) ativar, defender 90 s e correr até a zona de fuga; (b) só chegar ao fim; (c) com veículo (barco ou helicóptero) | **(a)**. Mesmo sistema de zonas, sem arte nova |
| D14 | Onde fica no lobby | (a) um modo novo "Campanha" no seletor atual; (b) tela própria com escolha de mapa | **(a)** na v1 (um mapa só). Tela própria quando houver 2 mapas |
| D15 | Especiais na v1 | (a) nenhum; (b) Explosivo; (c) Explosivo e Atirador | **(b)** no PR 8, **(c)** no PR 9. Só o tanque é obrigatório (evento final) |

### O que preciso saber do F3

Não são decisões do usuário, mas definem o que o F3 entrega. Ficam registradas aqui para o F3 ver:

1. Bot que **anda e ataca corpo a corpo**, sem arma de fogo, já é suficiente para o PR 3.
2. API para o diretor: criar bot de um `BotKind`, remover, acordar, contar vivos por tipo.
3. Vida máxima e multiplicadores de dano e de velocidade por bot.
4. Bots em time à parte, sem lotar o grupo do modo Squad.
5. Revezar o pensamento da IA entre ticks.
6. A medição de 1, 5 e 20 bots (tick e kB/s por jogador) publicada, porque o teto do diretor sai dela.
