# F4. Mapas desenhados e mapas por modo: desenho

- Situação: **aprovada** pelo usuário com as recomendações da seção 7 (nota `docs/decisions/0010-hand-made-maps.md`).
  O v0 (PR 1 a 3 da seção 6: o formato, a Rua Sem Saída e o Pátio Quadrado) está pronto. As plantas deste documento são o
  rascunho: o que vale é `docs/maps/<id>.svg`, gerado do jogo.
- Item do roadmap: F4 em `ROADMAP.md`. Depende de F2 (feito). Os modos M1, M2 e M3 e os bots (F3) já
  existem e passam a poder usar os mapas novos.
- Como ler: as seções 1 a 6 descrevem a proposta. A seção 7 lista o que **só o usuário decide**; cada
  linha traz a recomendação, mas nada vale até a pessoa responder. Depois da resposta, as decisões
  viram uma nota em `docs/decisions/` (próximo número livre) e o `ROADMAP.md` é atualizado.
- Direção do usuário: mapas **envolventes e ricos em detalhes**, com o máximo do que o jogo original
  já tem (construções, subterrâneo em camadas, bunkers, salas com segredos), alguns **inspirados em
  mapas famosos** de Counter-Strike, Call of Duty e Battlefield, e cada mapa **classificado pelos modos**
  em que funciona.
- Todo número de tamanho aqui é **valor inicial para afinar no playtest**. Os tamanhos de prédio foram
  lidos das definições do repositório (`shared/defs/mapObjects/`), em unidades do jogo, com o prédio na
  orientação 0 (largura em x por altura em y). São aproximados: vêm dos colisores e dos pisos.
- **Licença (vale para o documento todo):** os mapas "inspirados em" reproduzem só a **planta, as rotas e
  o ritmo**. Nome, arte, logos, texturas e sons dos jogos originais são de terceiros e **não entram**.
  Cada conceito tem nome próprio e cita apenas "inspirado em <mapa> (<jogo>)". Os assets do survev
  seguem a licença do projeto e o `client/public/attribution.txt`; peça nova de arte precisa de
  atribuição nesse arquivo (e por isso esta proposta só usa arte que já existe).

## Resumo em uma página

| Peça | Proposta |
|---|---|
| Formato | Novo campo opcional `mapGen.layout` no `MapDef`: lista `{ tipo, pos, ori, camada }` lida pelo `GameMap` com o `genAuto` que já existe. Posição em unidades a partir do centro do mapa. Uma mudança de cerca de 20 linhas no `map.ts` (o mesmo campo que o M5 já propõe) |
| Nascimento | Lista de pontos por time em `client/src/arena/arenaMaps.ts`. Sem lista (mapa `arena`), nada muda |
| Regras | `ArenaRules.mapName` vira `maps: MapDefKey[]` (o primeiro é o padrão). Os modos atuais ficam com `["arena"]` |
| Lobby | `ArenaLobbyState.map` e a mensagem `setMap`. Quem escolhe (anfitrião, votação ou sorteio) é decisão do usuário |
| Teste | Teste do vitest por mapa, script que desenha a planta em SVG para revisar o PR e rota de desenvolvimento `?arenaMap=<id>` com um jogador sozinho |
| Mapas | 5 conceitos: **Rua Sem Saída** (Deathmatch), **Pátio Quadrado** (1v1 e 2v2), **Estação Norte** (túnel sob a praça), **Silo Zero** (bunker grande com salas secretas), **Duas Vias** (deserto, 3 rotas) |
| Tamanho | 96 a 200 unidades de lado (o `arena` tem 112 e 140). Teto provisório 200, a medir com `arenaNetStats()` |
| Entrega | 7 PRs pequenos. O **v0 são os PRs 1 e 2**: formato fixo, seletor do anfitrião e o Rua Sem Saída jogável no Deathmatch |
| Cuidado | Os bots só andam na camada 0 (`botNav.ts`): no subterrâneo ficam parados. Sem decisão, bots só na superfície |

## 1. O que o jogo já tem

### 1.1 O que dá para controlar num mapa

Tudo vem do `MapDef` (`shared/defs/mapDefs.ts`) e é gerado por `GameMap` (`server/src/game/map.ts`).
O servidor manda ao cliente só o nome do mapa, a semente, o tamanho e os rios; os objetos chegam
pelo fluxo normal de objetos do jogo. Por isso uma posição escolhida no servidor aparece igual em
todos os clientes.

| O que | Campo | Controle hoje |
|---|---|---|
| Tamanho | `mapGen.map.baseWidth`, `baseHeight`, `scale.small/large`, `extension` | Total. Largura jogável = `baseWidth x escala` (a borda de 24 de praia e grama de cada lado vem do `extension` 48). O `arena` tem 112 jogável (160 no total) e 140 no 3v3. A escala grande vale quando o time tem 3 ou mais (`teamMode` maior que Duo); num mapa novo, ponha `small = large` |
| Formato | `baseWidth` e `baseHeight` separados | Possível, mas **todos os mapas atuais são quadrados** (risco do M5; testar no PR 1) |
| Rios e lagos | `mapGen.map.rivers` (`weights`, `lakes`, `masks`, `smoothness`) | Largura e quantidade; o traçado vem da semente. Lago com `spawnBound` pequeno cai quase sempre no mesmo lugar |
| Terreno e cores | `biome.colors` (grama, água, praia, margem, subterrâneo) e `assets.atlases` | Total para cores. Prédios do deserto, da neve etc. só aparecem se o atlas do mapa for carregado (o teste `maps.test.ts` pega sprite faltando) |
| Objetos por quantidade | `fixedSpawns` | Quantos, não onde (posição sorteada) |
| Objetos por área | `densitySpawns` | Árvores, pedras, arbustos, caixas, barris |
| Objetos por lugar | `customSpawnRules.locationSpawns` (posição em fração do mapa, raio, `retryOnFailure`) | Posição quase fixa (raio 0 = ponto exato), **orientação sorteada**, e se não couber o jogo tenta de novo |
| Escolha entre tipos | `randomSpawns` (`choose` de uma lista), `spawnReplacements` (troca um tipo por outro) | Total |
| Nomes no mapa | `places` | Total |
| Gás, aviões | `gameConfig.gasStages`, `planes` | Total (o `arena` zera os aviões e define gás próprio) |
| Posição exata | `GameMap.genAuto(tipo, pos, camada, ori, escala)` | Já existe (prédio, estrutura, obstáculo, decalque, `loot_spawner`). **Falta só uma lista que o gerador leia**: é o `layout` da seção 2 |
| Semente | `GameMap.init(seed?)` | Aceita semente fixa. Hoje o `MapDef` não guarda uma |

### 1.2 Camadas, escadas, portas e segredos

- **Camada 0 é o chão e a camada 1 é o subterrâneo.** Uma `Structure` empilha prédios por camada: o
  índice em `layers` é a camada (`layers[0]` a superfície, `layers[1]` o subsolo). Uma escada (obstáculo
  `stairs_*`, `bunker_*_stairs_*`, `barn_basement_stairs_01`) liga as duas. Colisão e tiro valem por camada: quem está embaixo
  não é atingido por quem está em cima,.
- **Entrada de bunker:** o prédio de superfície é pequeno (escotilha de 4x7 a 10x12) ou grande
  (hidra 61x107, nuvem 33x84). O subsolo é outro prédio (`..._sublevel_..`) com portas, armários e
  salas ("compartments").
- **Portas comuns** (`house_door_*`, `lab_door_*`): abrem por uso. **Portas de uso único**
  (`cell_door_01`, `vault_door_*`): abrem uma vez (`openOnce`); o cofre leva 4,1 s para abrir.
  **Portas secretas** (`saloon_door_secret`, `secret_door_club`, `lab_door_locked_01`): `canUse: false`,
  só abrem quando o **quebra-cabeça** do prédio é resolvido (`puzzle` em `shared/defs/puzzles.ts`:
  garrafas coloridas do saloon, 4 interruptores do clube, 6 botões dos gêmeos, 5 botões da reserva).
  O quebra-cabeça fica dentro do prédio: pôr o prédio no mapa já traz o segredo.
- **Paredes quebráveis:** os obstáculos têm `destructible` e vida. Quebram: caixas (`crate_*`, 75 de
  vida), barris (150), pedras (250), árvores (175), pilhas de lenha, janelas e `glass_wall_*`, e as
  paredes de madeira (`shack_wall_*`, `hut_wall_int_*`). **Não quebram:** `concrete_wall_ext_N`,
  `brick_wall_ext_N`, `metal_wall_ext_N` (o N é o comprimento), sacos de areia, silos (300), paredes de
  madeira "perm" (`wood_perm_*`, `reserve_perm_*`).
- **Esconderijo:** arbustos (`bush_*`) escondem quem entra, sem colisão.
- **Não existe veículo** (nem carro, nem ônibus) nas definições. Contêineres, caixas e barris fazem esse papel.
- **Bots:** `botNav.ts` só enxerga obstáculos da camada 0 (`obstacle.layer !== 0` é descartado), então
  um bot **não desce** a um subterrâneo e não acha o caminho de volta. O nascimento e o renascimento da
  arena também forçam `layer = 0`.
- **Renascimento:** `ArenaGame._getRespawnPos` sorteia pontos de todo o mapa que não tenham obstáculo, água
  ou gás. Num mapa com **salas fechadas** (cofre, casa de banho do clube) o ponto sorteado pode cair
  dentro delas. Por isso um mapa feito à mão precisa de lista própria de pontos (seção 2).

### 1.3 Catálogo

Tamanho = x por y com orientação 0 (o prédio gira em passos de 90 graus: orientações 1 e 3 trocam x e y).
"Modos" diz onde a peça rende, não onde ela é obrigatória. 1v1, 2v2, DM e TDM são os modos do lobby,
Gungame é o M2.

**Prédios na superfície**

| Def | O que é | Tamanho | Subterrâneo | Segredo | Aparece em | Serve bem para |
|---|---|---|---|---|---|---|
| `house_red_01`, `house_red_02` | casa de um andar, 1 porta, janelas quebráveis | 38x35, 38x37 | não | não | `main` e variantes, `faction` | DM, TDM, Gungame (bairro) |
| `mansion_structure_01/02/03` | mansão com porão por escada interna, 3 portas, muito loot | 63x52, porão 26x26 | **sim** (porão) | não | `main` (sorteio), `halloween` (02), `beach` (03) | DM, TDM 2v2 e 3v3 (casa grande) |
| `barn_01`, `barn_02` | celeiro, 2 portas; o 02 traz um porão por escada | 56x38, porão 30x14 | **sim** (só o 02) | não | `main`, `desert` | TDM, Gungame |
| `warehouse_01/02/03` | galpão comprido; o 03 tem porta | 70x32, 55x25, 70x32 | não | não | `main` e variantes | corredor coberto em qualquer modo |
| `bank_01` | banco com cofre | 32x37, cofre 20x21 | não | cofre de uso único (`vault_door_main`, 4,1 s) | `main` (sorteio) | DM, 1v1 de interior |
| `police_01` | delegacia com celas e armários | 85x47 | não | celas de uso único | `main` (sorteio) | TDM 2v2, 1v1 de interior |
| `greenhouse_01/02` | estufa com **laboratório subterrâneo** (bunker "chrys") | 40x50, lab 29x18 e 3 salas (28x26, 20x20, 20x30) | **sim** | cofre com interruptor e quebra-cabeça de 4 peças | `main`, `desert`, `snow` | TDM, Gungame (rota de flanco) |
| `club_complex_01` | clube em cima e **casa de banho embaixo** | 72x73 (clube 62x64, banho 56x96) | **sim** | `secret_door_club` (4 interruptores), cofre e armário no banho | `potato`, `cobalt` | TDM, Gungame |
| `saloon_structure_01` | saloon com adega | 45x45, adega 30x18 | **sim** | `saloon_door_secret` (garrafas coloridas, barril, arma) | `desert` (dentro da `desert_town_01`) | DM, TDM |
| `reserve_structure_01` | reserva com arsenal, segurança e **cofre** no subsolo | 136x76, subsolo 140x70 | **sim** | cofre com 5 botões, portas de laboratório | `desert` (`desert_town_02`) | só mapa grande (3v3, campanha) |
| `desert_town_01/02` | bairros inteiros do deserto | 135x240, 170x146 | sim (saloon, reserva) | sim | `desert` | só como inspiração (grandes demais) |
| `logging_complex_01/02/03`, `workshop_complex_01`, `camp_01`, `junkyard_01` | serraria, oficina, acampamento, ferro-velho | 110x100, 70x70 | não | não | `woods`, `snow`, `halloween` | TDM 3v3, cenário de borda |
| `teahouse_01`, `teahouse_complex_01s`, `teapavilion_01` | casas de chá | 28x23, 48x36, 22x43 | não | não | `main`, `potato` | quintais e enfeite |
| `shack_01/02`, `outhouse_01/02`, `saferoom_01`, `panicroom_01`, `perch_01` | casinhas e salas pequenas | de 9x12 a 14x16 | não | não | `main`, `savannah` | garagens, abrigos, cantos |
| `container_01/02/03/06` | contêiner de carga, ótimo para ônibus e muro | 5x16 (em pé na orientação 0) | não | não | todos os mapas, `arena` | cobertura em tudo |

**Bunkers (estruturas com subsolo)**

| Def | Entrada (superfície) | Subsolo | Segredo | Aparece em | Serve bem para |
|---|---|---|---|---|---|
| `bunker_structure_01` (ovo) | escotilha 4x7 | 20x18, 1 porta | não | `main` (5%), `faction` | esconderijo pequeno |
| `bunker_structure_03` (tempestade) | escotilha 10x12 | 36x18, 2 portas | não | quase todos os mapas | porão de depósito |
| `bunker_structure_06` (machadinha) | escotilha 10x12 | 26x18 e 3 salas (32x26, 32x30, 38x20), muito loot | não | nenhum mapa o põe; só aparece dentro de outro prédio do modo | Gungame de bunker |
| `bunker_structure_02` (hidra) | prédio 61x107 | 69x100, 4 portas de laboratório, salas 19x25, 50x42 e 18x18 | não | `main`, `potato` | **bunker grande** (Silo Zero) |
| `bunker_structure_05` (travessia) | escadas nas duas pontas | 76x56 e sala 34x35 (`crossing_door_01`) | porta de sala | `main` (sobre rios) | **túnel** (Estação Norte, Duas Vias) |
| `bunker_structure_09` (gêmeos) | escada 4x7 | 32x22, porta trancada `lab_door_locked_01` | 6 botões coloridos abrem | `cobalt` | sala secreta com ordem de botões |
| `bunker_structure_10` (nuvem) | prédio 33x84 | 90x90 e 2 salas | não | `savannah` | bunker grande, plano B |
| `bunker_structure_07` (olho) | escotilha 4x7 | 28x34 | cofre que exige o quebra-cabeça `bunker_eye_02` (peças nos outros 6 bunkers) | `woods`, `halloween` | **não serve** fora do jogo base sem os 6 bunkers |
| `bunker_structure_04` (concha) | só na beira da água | 53x42 e sala 30x31 | não | `main` | só se o mapa tiver água |

**Cobertura e paredes** (obstáculos): `crate_*`, `mil_crate_*`, `barrel_*`, `stone_*`, `tree_*`, `bush_*`
(esconde), `woodpile_01`, `sandbags_01/02`, `silo_01`, `hedgehog_01` e `hedgehog_wall`, `concrete_wall_ext_N`,
`brick_wall_ext_N`, `metal_wall_ext_N`, `glass_wall_*`, `planter_*`, `table_*`, `bookshelf_*`, `couch_*`.
Cada tipo traz sua vida e se quebra, como na lista acima.

### 1.4 O que os mapas originais usam

`main` e variantes (512 de base): casas, galpões, celeiros, bunkers e 2 de {mansão, delegacia, banco}
sorteados. `desert`: `desert_town_01/02`, saloon e reserva. `woods`: serraria, oficina, bunker olho.
`savannah`: bunker nuvem, cobertura de mato. `cobalt`: bunker gêmeos, clube. `potato`/`faction`:
clube e casas em faixas. O `arena` usa só cobertura sorteada e dois contêineres.

## 2. Como fazer um mapa à mão

### 2.1 Formato: lista de objetos fixos (`mapGen.layout`)

```ts
// MapDef.mapGen (campo novo e opcional; sem ele o gerador de hoje roda igual)
layout?: Array<{
    type: string;      // qualquer def de mapObjects (prédio, estrutura, obstáculo, decalque, loot_spawner)
    pos: Vec2;         // unidades do jogo a partir do centro do mapa (x para a direita, y para baixo)
    ori?: number;      // 0 a 3 (passos de 90 graus). Sem valor, vale o padrão da def
    layer?: number;    // 0 chão (padrão), 1 subterrâneo
    scale?: number;    // só obstáculos
}>;
```

- `GameMap.generateObjects` percorre `layout` **antes** de `fixedSpawns` e `densitySpawns`, chamando
  `genAuto`. O `genAuto` já registra os limites no grid, então o enchimento sorteado desvia do que foi
  posto à mão. Mudança no `map.ts`, que é código do jogo base e compartilhado: cerca de 20 linhas.
- O M5 propõe o **mesmo campo** (opção B de `docs/design/m5-campaigns.md`). Quem chegar primeiro
  escreve; o outro reaproveita. A proposta é o F4 escrever.
- Ajudante `shared/defs/maps/layoutHelpers.ts`: `mirror(itens, "x" | "y" | "ponto" | "rot4")` devolve
  os itens espelhados com a orientação corrigida, e `row(...)` repete um item em linha. Um mapa
  simétrico é escrito **uma vez** (um quarto ou metade) e o helper gera o resto, então a simetria não
  depende de olho.
- Preenchimento: `densitySpawns` fica **vazio** nos mapas simétricos (o sorteio quebraria a justiça) e
  leve nos de Deathmatch (árvores e pedras na borda). É escolha por mapa (decisão D7).
- Terreno: sem rios nem lagos na primeira leva. Uma `mapGen.seed` opcional (mesmo traçado de praia e
  rio em toda partida) só entra se algum mapa precisar de água.
- Um mapa é um `MapDef` novo em `shared/defs/maps/`, registrado em `mapDefs.ts`, que herda de `Arena`
  (sem aviões, gás próprio, `scale.small = scale.large`), como o M5 faz com `campaign_01`.

### 2.2 Nascimento e renascimento: lista por mapa

Hoje `ArenaGame._getTeamSpawnCenter` espalha os times num anel em volta do centro e o renascimento
sorteia qualquer ponto livre. Num mapa feito à mão isso põe gente dentro de sala fechada ou de costas
para o inimigo. Proposta: `client/src/arena/arenaMaps.ts`.

```ts
interface ArenaMapInfo {
    id: MapDefKey;
    label: string;                                // nome no lobby
    spawns: Array<{ team?: number; pos: Vec2 }>;  // pos a partir do centro. Sem team: vale para qualquer time
    noSpawn?: Array<{ pos: Vec2; rad: number }>;  // salas fechadas, cofres, escadas
    symmetric?: boolean;                          // o teste confere a simetria
}
```

- Início da rodada: cada time usa os pontos com o seu `team` (um ponto por jogador, com folga de 5).
- Renascimento: entre os pontos da lista, o **mais longe do inimigo vivo mais próximo**
  (`minSpawnRad` 25 ainda vale); sem ponto bom, o mais distante.
- Mapa sem entrada em `ArenaMaps` (o `arena`): o código de hoje, **sem mudança**.

### 2.3 O que muda em `ArenaRules`

```ts
interface ArenaRules {
    // ...
    maps: MapDefKey[];   // mapas aceitos pelo modo; o primeiro é o padrão (era `mapName`)
}
```

- Os modos atuais (1v1, 2v2, 3v3, 1v1v1, aug1v1, aug2v2) ficam com `maps: ["arena"]` e jogam como hoje.
  Os novos entram na lista de cada modo conforme a tabela da seção 5 (e o D1 do usuário).
- `ArenaGame` recebe o mapa escolhido no construtor (`mapName`) e o confere com `rules.maps`; um nome
  fora da lista cai no padrão. `teamModeOf(teamSize)` continua decidindo o `teamMode` e, por isso, o
  tamanho (pequeno ou grande); um mapa novo com `scale.small = scale.large` fica igual nos dois.
- O teste confere que cada mapa de `maps` existe em `MapDefs` e em `ArenaMaps` (com um ponto por
  jogador de cada time) e que a capacidade do modo cabe nos pontos.

### 2.4 Lobby

`ArenaLobbyState` ganha `map: MapDefKey` e `ArenaCtlMsg` ganha `{ t: "setMap"; map }`. Ao trocar o
modo, o mapa volta ao padrão do modo se o atual não for aceito. O lobby só lista `rules.maps` do modo
escolhido. Quem decide o mapa (anfitrião, votação, sorteio) está na decisão D3; a v0 é só o anfitrião.

### 2.5 Como testar rápido

1. **Teste do vitest por mapa** (`tests/src/arenaMaps.test.ts`, no estilo de `arena.test.ts`):
   cada item de `layout` existe depois de gerar o mapa (contagem por tipo); nenhum ponto de
   nascimento cai em obstáculo, em água ou fora do mapa (`canPlayerSpawn`); todos os pontos de times
   diferentes se ligam por caminho na grade de navegação dos bots (reuso do `botNav`, camada 0); em
   mapa `symmetric` a contagem por tipo é igual nos dois lados e os pontos são espelhados; limite de
   objetos. O `maps.test.ts` que já existe confere sprites e loot de todo mapa do `MapDefs`.
2. **Planta em SVG** (`scripts/arena-map-svg.ts`): lê `layout` e `ArenaMaps` e escreve
   `docs/maps/<id>.svg` com os colisores dos prédios (por `getBoundingCollider`), a cor por tipo e os
   pontos numerados. É o que se abre no PR para rever o mapa **sem rodar o jogo**.
3. **Ver no jogo, sozinho:** `pnpm dev:client` e `http://localhost:3000/?arenaMap=<id>`. Só em
   desenvolvimento (`import.meta.env.DEV`): cria uma sala de um jogador com regra de treino (sem
   vitória, sem gás, renasce em 3 s, kit à escolha) e `&bots=2` põe bots. Sem essa rota, o modo precisa de 2 jogadores (`arenaStartProblem`).
4. **De ponta a ponta** (`AGENTS.md`): no PR 2 (lobby) rodar duas páginas com `playwright-core`:
   uma cria a sala e escolhe o mapa, a outra entra e confere o nome e o mapa na tela.

### 2.6 Tamanho e desempenho P2P

O anfitrião roda física, bots e rede no navegador (ver `ARENA.md`). O custo cresce com a quantidade de
objetos que cada jogador vê e com os bots, não com a área vazia.

| Referência | Largura jogável | Observação |
|---|---|---|
| `arena` pequeno (1v1, 2v2, DM, Gungame) | 112 | medido no F3 (nota 0009): 0,2 a 0,5 ms por tick com 1 a 5 bots no navegador |
| `arena` grande (3v3, TDM 3v3) | 140 | sem medida própria |
| Proposta, mapa de 1v1 e 2v2 | 96 a 128 | ritmo de contêiner a contêiner em poucos segundos (velocidade 12 por segundo) |
| Proposta, DM e TDM 2v2 | 120 a 160 | |
| Proposta, 3v3 | 160 a 200 | |
| Teto provisório | 200 de lado | **a medir no PR 2** com `arenaNetStats()` (tick e kB/s por jogador) com 4 jogadores e 4 bots; se o tick passar de 5 ms, baixar |
| Mapa normal do survev | cerca de 610 | 9 vezes a área de 200x200 |

Os tiros chegam a 100 a 500 unidades (`bulletDefs`), bem mais que o mapa: as linhas de visão (paredes,
quinas) é que fazem o ritmo, não o alcance.

### 2.7 Riscos a conferir no PR 1 (nada disso foi testado ainda)

- Estruturas que o jogo base só põe em certo terreno (`bunker_structure_04` na água, `_05` sobre
  rio, `genOnWaterEdge`, `genBridge`) **com `genAuto` direto**: o gerador não confere o terreno, mas
  arte e colisão podem esperar água. Conferir a `_05` em terra firme antes de depender dela (Estação
  Norte e Duas Vias).
- Mapa **não quadrado** (Estação Norte tem 176x112): o terreno e o minimapa aceitam largura e altura
  separadas, mas nenhum mapa atual prova isso. É o mesmo risco do M5.
- Posição das escadas do túnel (a planta da Estação Norte supõe 34 para cada lado do centro) e orientação das portas e da escada de cada prédio: `ori` 0 a 3 muda o lado da porta; ajustar no
  playtest com a planta SVG.
- Peças pequenas (`saferoom_01`, `panicroom_01`, `club_vault`) são filhas de prédios maiores; conferir
  se funcionam sozinhas.
- Bots no subterrâneo: ficam parados em cima da escada (camada 0 só). Decisão D9.
- Mapa com `densitySpawns` vazio e `fixedSpawns` vazio: o gerador atual aceita (o `birthday` não tem
  `fixedSpawns`), mas conferir os `importantSpawns` e os `places`.

## 3. Recriações: candidatos

Só planta, rotas e ritmo. Nome próprio vem na seção 4. "Cabe" diz se funciona em **visão de cima** e
no **tamanho que o P2P aguenta** (até 200).

| # | Candidato (jogo) | Por que funciona (ou não) | Modo | Peças do survev (subterrâneo e segredo) |
|---|---|---|---|---|
| 1 | Nuketown (Call of Duty) | **Cabe.** Duas casas frente a frente, rua curta, quintais: o ritmo é de contato rápido, ideal para vista de cima, 120x120 | DM, TDM 2v2, Gungame | 2 mansões com porão (`mansion_structure_0x`), contêiner de ônibus, sacos de areia. Segredo: passagem entre porões (peça nova, depois) |
| 2 | Shipment (Call of Duty) | **Cabe muito bem.** Mapa minúsculo de contêineres, caos puro; 96x96 | 1v1, 2v2, 1v1v1, DM, Gungame | `container_01/02/03/06` e sacos de areia, nada mais. Sem subterrâneo (de propósito) |
| 3 | Rust (Call of Duty) | **Cabe pela metade.** A graça é a torre de sniper (altura), que a vista de cima perde; sobram 2 corredores e um pátio, 140x110 | DM, TDM | galpão, contêineres, `silo_01`; subsolo de `bunker_structure_03` como atalho |
| 4 | Crash (Call of Duty) | **Cabe.** Rua em cruz com casas dos dois lados e um centro aberto; 150x150 | TDM 3v3 | 4 `house_red_0x`, galpão, banco no canto; porão do `barn_02` |
| 5 | Dust II (Counter-Strike) | **Cabe.** Três rotas (longa, meio, túneis) e dois pontos; rende em planta | TDM 3v3, 2v2 | `barn_01`, saloon (`saloon_structure_01`, segredo das garrafas), túneis (`bunker_structure_05`) |
| 6 | Inferno (Counter-Strike) | **Cabe.** Vielas estreitas e casas; ótimo para armas curtas e Gungame; 150x150 | Gungame, TDM | muros `concrete_wall_ext_N`, casas, `hedgehog_01`; sem subterrâneo |
| 7 | Nuke (Counter-Strike) | **Cabe bem.** Silos, planta industrial e **dois níveis**: o nível de baixo vira o subterrâneo; 160x160 | Gungame, TDM, DM | `silo_01`, galpões, bunker hidra, estufa com laboratório, clube; segredos por quebra-cabeça |
| 8 | Office (Counter-Strike) | **Cabe.** Quase tudo é interior, bom para mapa pequeno; 100x100 | 1v1, 2v2 | `police_01` (85x47, celas) mais `warehouse_02`; sem subterrâneo |
| 9 | Metro (Battlefield) | **Cabe como recorte.** O original é uma praça com 3 faixas e o metrô de ligação; recorte: **praça, escada, túnel** (sem a cidade em volta); 176x112 | TDM, DM | `bunker_structure_05` (túnel de 76 com sala técnica), galpões, sacos de areia |
| 10 | Operation Locker (Battlefield) | **Cabe.** Dois galpões grandes, corredor central, corredores laterais; vira 110x110 em um nível | 1v1, 2v2, DM | 2 `warehouse_0x`, contêineres, arsenal em `bunker_structure_06` (porão) |
| 11 | Grand Bazaar (Battlefield) | **Só em recorte.** O original é enorme; recorte: **a rua do mercado e duas travessas**, 200x80; lojas são casas pequenas | TDM 3v3 | `teahouse_01`, `house_red_0x`, `barn_02` (porão), `saloon_structure_01` (loja secreta) |
| 12 | Seine Crossing (Battlefield) | **Só em recorte.** O original é uma avenida longa com ponte; recorte: **a avenida central com prédios em ruínas**, sem ponte nem rio, 180x90 | TDM 3v3 | `bank_01`, `police_01`, `hedgehog_01`, muros de concreto; subsolo do clube se couber |

Descartados (motivo): **Mirage e Italy** (CS), parecidos com Dust II e Inferno; **Terminal** (Call of
Duty), interior de aeroporto, pede peças novas; **Killhouse** (Call of Duty), treino pequeno demais;
**Ziba Tower** (Battlefield), a graça é a altura.

## 4. Conceitos de mapa

Cinco mapas, com dois de Call of Duty, dois de Counter-Strike e um de Battlefield, mais o pedido do
usuário: **Rua Sem Saída** (estilo Nuketown, Deathmatch), **Pátio Quadrado** (compacto e simétrico,
1v1 e 2v2) e **Silo Zero** (bunker grande com salas secretas, Team Deathmatch e Gungame).
Convenção das plantas: o eixo x vai para a direita e o y para baixo, com a origem no centro. Cada letra
é um objeto (legenda embaixo da planta), `~` é subterrâneo (camada 1), `.` é chão livre.

### 4.1 Rua Sem Saída (inspirado em Nuketown, Call of Duty)

| Ficha | |
|---|---|
| Modos | **Deathmatch** (2 a 4), Team Deathmatch 2v2, Gungame |
| Tamanho | 120x120 jogável (`baseWidth` 120, `baseHeight` 120, escala 1) |
| Ritmo | De uma casa à outra em 6 a 8 s. Tudo é perto da rua. Contato em 5 s |
| Preenchimento | Pedras, lenha e árvores só na borda (`densitySpawns` leve); o resto é fixo |

```text
+------------------------------------------------+
|..AAAAAAAAAAAAAAAAAAAAAAAAAApp..................|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA.....gggggg.........|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA.....gggggg..11.....|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....................|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA................rrr.|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....................|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA............kkk.....|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....kkk........ww...|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....kkk........ww...|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....................|
|..AAAAAAAAAAAAAAAAAAAAAAAAAA....................|
|..ss........OOOOOOO..........OOOOOOO........pp..|
|..pp........OOOOOOO..........OOOOOOO........ss..|
|....................BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|....................BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|...ww........kkk....BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|...ww........kkk....BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|.....kkk............BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|....................BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|.rrr................BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|....................BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|.....22..gggggg.....BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|.........gggggg.....BBBBBBBBBBBBBBBBBBBBBBBBBB..|
|..................ppBBBBBBBBBBBBBBBBBBBBBBBBBB..|
+------------------------------------------------+
```

Escala: 1 coluna = 2,5 unidades, 1 linha = 5 unidades. `A` e `B` = mansão com porão (`mansion_structure_02`
e a mesma girada 180 graus), `O` = ônibus (`container_02`, de lado), `g` = garagem (`shack_01`),
`k` = carros (caixas e barris), `s` = sacos de areia, `w` = lenha, `r` = pedras, `1` e `2` = nascimento
do time 1 e do 2 no TDM, `p` = nascimentos extras do DM.

- **Construções:** 2 `mansion_structure_02` (casa A ao norte, casa B ao sul, simetria de ponto), 2 `container_02`
  como ônibus na rua, 2 `shack_01` de garagem, 2 `sandbags_01` nas pontas da rua, caixas e barris
  (`crate_02`, `barrel_01`) como carros, `stone_01` e `woodpile_01` nos quintais.
- **Subterrâneo:** o **porão de cada mansão** (26x26, escada interna), cada um com loot e uma saída
  só: é esconderijo de risco, não rota. Com a peça nova da decisão D8 (túnel secreto entre os dois
  porões), o porão vira rota secreta; fica para o PR 7.
- **Rotas:** (1) a **rua** no meio, com os dois ônibus como meia-cobertura; (2) **dentro da casa**, da
  porta da frente aos fundos, atirando pelas janelas; (3) o **quintal** por trás da própria casa, que
  liga o seu lado ao canto do inimigo pela borda do mapa. A garagem do quintal tem 2 saídas.
- **Nascimentos:** TDM: time 1 no quintal nordeste (40 a 48, -50 a -44) e time 2 no quintal sudoeste
  (espelho). DM: 6 pontos fixos (os dois quintais, as duas pontas da rua e o fundo de cada casa); o
  renascimento escolhe o ponto mais longe do inimigo vivo.
- **Verificar:** lado da porta da mansão por orientação (a planta supõe a porta voltada para a rua).

### 4.2 Pátio Quadrado (inspirado em Shipment, Call of Duty)

| Ficha | |
|---|---|
| Modos | **1v1, 2v2, 1v1v1, aug1v1, aug2v2**, DM (2 a 4), Gungame |
| Tamanho | 96x96 jogável |
| Simetria | **Rotação de 90 graus** (4 vias): qualquer canto é justo; o teste confere |
| Preenchimento | Nenhum (`densitySpawns` e `fixedSpawns` vazios) |

```text
+------------------------------------------------+
|................................................|
|...AA.aa............OOOOOOOO...............XX...|
|...AA.aa............OOOOOOOO...............XX...|
|..............ssssss............................|
|................................................|
|................................................|
|................................................|
|..................OOOOOOOO..............s.......|
|..................OOOOOOOO..............s.......|
|..................OOOOOOOO...OOOO.......s.......|
|..OOOO.......................OOOO.........OOOO..|
|..OOOO.........OOOO...kkkk...OOOO.........OOOO..|
|..OOOO.........OOOO...kkkk...OOOO.........OOOO..|
|..OOOO.........OOOO.......................OOOO..|
|.......s.......OOOO...OOOOOOOO..................|
|.......s..............OOOOOOOO..................|
|.......s..............OOOOOOOO..................|
|................................................|
|................................................|
|................................................|
|............................ssssss..............|
|...XX...............OOOOOOOO............bb.BB...|
|...XX...............OOOOOOOO............bb.BB...|
|................................................|
+------------------------------------------------+
```

Escala: 1 coluna = 2 unidades, 1 linha = 4 unidades. `O` = contêiner (`container_01`, 5x16, em pé ou deitado),
`s` = sacos de areia, `k` = pilha de caixas baixas no centro, `A`/`a` = nascimento do time 1 (canto noroeste),
`B`/`b` = do time 2 (sudeste), `X` = os outros dois cantos (1v1v1 e DM).

- **Construções:** 8 `container_01` (4 em catavento no centro, 4 no meio de cada borda), 4 pares de
  `sandbags_01` nos cantos, 1 grupo de `crate_02` no centro. Nada mais: é o mapa mais barato de todos.
- **Subterrâneo e segredos:** nenhum (o ritmo depende de ver o inimigo de longe). Variante opcional
  para o PR 7: um `bunker_structure_01` (ovo) no centro, para quem quer arriscar um esconderijo.
- **Rotas:** o catavento cria 4 corredores em volta do centro; as bordas dão a volta por fora. Todo
  cruzamento tem cobertura a 4 passos.
- **Nascimentos:** 1v1: cantos noroeste e sudeste; 2v2: dois pontos lado a lado por time (afastados
  6); 1v1v1 e DM: os 4 cantos, e o renascimento sorteia entre eles o mais longe do inimigo.
- **Modos clássicos:** com `maps: ["arena", "patio_quadrado"]` no 1v1 e no 2v2 o anfitrião escolhe.
  Como vale para modos que hoje só usam o `arena`, é a decisão D9.

### 4.3 Estação Norte (inspirado em Metro, Battlefield)

| Ficha | |
|---|---|
| Modos | **Team Deathmatch 2v2 e 3v3**, DM (2 a 4); 2v2 clássico aceita |
| Tamanho | 176x112 jogável (retângulo; depende do teste de mapa não quadrado) |
| Recorte | Só a **praça com as duas escadas do metrô e o túnel**: sem a cidade em volta, sem os prédios altos |
| Simetria | Espelho nos dois eixos, mapa de lados iguais |

```text
+--------------------------------------------+
|.........hhh................................|
|.........hhh.WWWWWWWWWWWWWWWWWW..kk.........|
|.........hhh.WWWWWWWWWWWWWWWWWW..kk.........|
|.............WWWWWWWWWWWWWWWWWW.............|
|.............WWWWWWWWWWWWWWWWWW.............|
|.............WWWWWWWWWWWWWWWWWW.............|
|OO...........WWWWWWWWWWWWWWWWWW...........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO..........~~~~wsw~~~~~~wsw~~~~..........OO|
|......ss...t~~~~~s~~~~~~~~s~~~~~t...ss......|
|...OO.ss....~~~~~~~~~~~~~~~~~~~~....ss.OO...|
|.11OO.......~T~~~~~~~~~~~~~~~~T~.......OO22.|
|.11OO.......~T~~~~~~~~~~~~~~~~T~.......OO22.|
|...OO.ss....~~~~~~~~~~~~~~~~~~~~....ss.OO...|
|......ss...t~~~~~s~~~~~~~~s~~~~~t...ss......|
|OO..........~~~~wsw~~~~~~wsw~~~~..........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO..........~WWWWWWWWWWWWWWWWWW~..........OO|
|OO...........WWWWWWWWWWWWWWWWWW...........OO|
|.............WWWWWWWWWWWWWWWWWW.............|
|.............WWWWWWWWWWWWWWWWWW.............|
|.............WWWWWWWWWWWWWWWWWW.............|
|.........kk..WWWWWWWWWWWWWWWWWW.hhh.........|
|.........kk..WWWWWWWWWWWWWWWWWW.hhh.........|
|................................hhh.........|
+--------------------------------------------+
```

Escala: 1 coluna = 4 unidades, 1 linha = 4 unidades. `W` = galpão (`warehouse_03`, 70x32; dois, norte e sul),
`O` = contêineres das bases, `T` = escada do túnel (`bunker_structure_05`), `~` = túnel e sala técnica
embaixo (76x56), `s` = sacos de areia, `w` = muro baixo de concreto (`concrete_wall_ext_8`), `t` = pedras,
`h` = escotilha de depósito (`bunker_structure_03`, 36x18 embaixo), `k` = caixas, `1`/`2` = times.

- **Construções:** 2 `warehouse_03`, 1 `bunker_structure_05` no centro (túnel), 2 `bunker_structure_03`
  (porões de depósito), 8 `container_01/02`, 12 `sandbags_01`, 4 `concrete_wall_ext_8`, pedras.
- **Subterrâneo:** o **túnel** liga as duas escadas do meio (a 34 do centro de cada lado) e tem uma
  **sala técnica** (34x35, porta `crossing_door_01`, armários) para flanquear por baixo. As escotilhas
  dos depósitos são esconderijos fechados, com uma só entrada.
- **Segredo:** a sala técnica é a "sala escondida" do mapa: quem a conhece sai do outro lado do
  túnel sem ser visto pelos dois galpões.
- **Rotas:** (1) o **parque central** aberto, em linha reta entre as bases, com sacos de areia a cada
  20; (2) os **becos** do norte e do sul, atrás dos galpões, estreitos; (3) o **túnel**, que cruza o
  parque por baixo e sai na escada do outro lado, a poucos passos da base inimiga.
- **Nascimentos:** time 1 na base oeste (-80, 0 e -80, 8), time 2 na base leste (espelho). Renascimento
  na base do próprio time ou, com o inimigo perto, no outro ponto da lista.
- **Verificar:** `bunker_structure_05` em terra firme e o retângulo (seção 2.7). Bots não descem ao túnel (D9).

### 4.4 Silo Zero (inspirado em Nuke, Counter-Strike)

| Ficha | |
|---|---|
| Modos | **Gungame, Team Deathmatch 2v2 e 3v3**, DM (2 a 4) |
| Tamanho | 160x160 jogável |
| Tema | Planta industrial com silos e o **bunker grande** no centro; o subsolo é metade do mapa |

```text
+----------------------------------------+
|GGGGGGGGGGGWWWWWWWWWWWWWWWWWW.........2.|
|GGGGGGGGGGGWWWWWWWWWWWWWWWWWW.........2.|
|GGGGGGGGGGGWWWWWWWWWWWWWWWWWW...........|
|GGGGGGGGGGGWWWWWWWWWWWWWWWWWW...........|
|GGGGGGGGGGGWWWWWWWWWWWWWWWWWW...........|
|GGGGGGGGGGG~~~~~~~~~~~~~~~~~~~ss~.......|
|G3GGGGGGGGGHHHHHHHHHHHHHHHHHHHHHHH......|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|...OO.HHHHHHHHHHHHHHHHHHHHHHHHHHHH.OO...|
|......HHHHHHHHHHHHHHHHHHHHHHHHHHHH....4.|
|.......~ss~~~~~~~~~~~~~~~~~~~~~~~.......|
|...........WWWWWWWWWWWWWWWWWW...........|
|...........WWWWWWWWWWWWWWWWWW....SSS....|
|...........WWWWWWWWWWWWWWWWWW....SSTT~~~|
|.1.........WWWWWWWWWWWWWWWWWW.....~TT~~~|
|.1.........WWWWWWWWWWWWWWWWWW.....~~~~~~|
+----------------------------------------+
```

Escala: 1 coluna = 4 unidades, 1 linha = 8 unidades. `H` = bunker hidra (`bunker_structure_02`, prédio de
superfície 107x61 virado de lado), `~` = subsolo do bunker (100x69) e do laboratório, `W` = galpão
(`warehouse_01`, 70x32; dois), `G` = estufa com laboratório (`greenhouse_01`), `T` = escada do bunker
gêmeos (`bunker_structure_09`), `S` = silo (`silo_01`), `O` = contêineres, `s` = sacos de areia,
`1` a `4` = nascimentos.

- **Construções:** 1 `bunker_structure_02` no centro, 2 `warehouse_01`, 1 `greenhouse_01` (noroeste),
  1 `bunker_structure_09` (sudeste), 2 `silo_01`, 4 `container_02`, sacos de areia. Opcional para
  mapa de 3v3: 1 `club_complex_01` no canto livre.
- **Subterrâneo:** o **bunker hidra** (subsolo 69x100 com 4 portas de laboratório e salas de 19x25,
  50x42 e 18x18) abaixo do prédio central; o **laboratório da estufa** (29x18 mais 3 salas) no noroeste; a
  **sala dos gêmeos** (32x22) no sudeste.
- **Segredos:** (1) a **estufa**: o cofre do laboratório abre por interruptor e quebra-cabeça de 4 peças; (2) os
  **gêmeos**: porta trancada, 6 botões coloridos na ordem; (3) o **clube**, se entrar: porta secreta com
  4 interruptores. Em **Gungame** (sem itens no chão, `noLoot`) o segredo não dá item: dá **rota**
  (o flanco subterrâneo e a sala de espera).
- **Rotas:** (1) **superfície**: por fora dos galpões; (2) **dentro do bunker** pela escada do prédio
  central, cruzando o centro por baixo; (3) a **volta pelos silos**, em campo aberto. O subsolo tem
  mais de uma sala e a hidra tem várias portas: dá para fugir por outra porta.
- **Nascimentos:** 4 pontos, um por quadrante externo; TDM 2v2: sudoeste e nordeste (os pontos 1 e 2 do
  desenho); Gungame e DM: os 4. O renascimento nunca usa a camada 1.
- **Verificar:** quantas escadas tem o prédio hidra (a planta supõe duas); portas e escada na
  orientação 1 (de lado).

### 4.5 Duas Vias (inspirado em Dust II, Counter-Strike)

| Ficha | |
|---|---|
| Modos | **Team Deathmatch 3v3 e 2v2** (a escala é a mesma). Não é para o Gungame |
| Tamanho | 160x160 jogável |
| Visual | Paleta de deserto (`biome.colors`) e atlas `desert` (o saloon só existe nele) |
| Simetria | **Assimétrico**, como o original: um lado chega por baixo, o outro por cima (decisão D6) |

```text
+----------------------------------------+
|HHHHHHHHHH................BBBBBBBBBBBBBB|
|HHHHHHHHHH.....OO111111...BBBBBBBBBBBBBB|
|HHHHHHHHHH.....OO.....OO..BBBBBBBBBBBBBB|
|HHHHHHHHHH.....OO.....OO..BBBBBBBBBBBBBB|
|HHHHHHTHHH............OO..BBBBBBBBBBBBBB|
|HHHHHHTHHH~~~~~..............w..........|
|~~~~~~~~~~~~~~~w.............w..........|
|~~~~~~~~~~~~~~~w.............w..........|
|~~~~~~~~~~~~~WWwWWWWWWWWWWW..w..........|
|~~~~~~~~~~~~~WWWWWWWWWWWWWW.LwLLLLLLLLLL|
|~~~~~~~~~~~~~WWWWWWWWWWWWWW.LwLLLLLLLLLL|
|~~~~~~~~~~~~~WWWWWWWWWWWWWW.LwLLLLLLLLLL|
|~~~~~~~~~~~~~~~.............LwLLLLLLLLLL|
|~~~~~~~~~~~~~~~.............LwLLLLLLLLLL|
|~~~~~~T~~~~~~~~..ssssss.....LwLLLLLLLLLL|
|......T.................................|
|...........OOOO..........OOOO...........|
|........................................|
|.................222222.................|
|........................................|
+----------------------------------------+
```

Escala: 1 coluna = 4 unidades, 1 linha = 8 unidades. `W` = prédio do meio (`warehouse_02`, 55x25),
`L` = loja do mercado (`saloon_structure_01`, com a sala secreta embaixo), `B` = ponto do celeiro
(`barn_01`), `H` = ponto da casa (`house_red_01`), `T` = escada dos túneis (`bunker_structure_05`, girado
de lado), `~` = túneis (56x76 na orientação 1), `O` = contêineres, `w` = muros de concreto,
`s` = sacos de areia, `1` = time 1 (norte), `2` = time 2 (sul).

- **Construções:** 1 `warehouse_02` central, 1 `saloon_structure_01`, 1 `barn_01`, 1 `house_red_01`,
  1 `bunker_structure_05` como túnel, 8 `container_01`, muros `concrete_wall_ext_N`, sacos de areia.
- **Subterrâneo:** os **túneis** do oeste ligam a base sul (escada ao sul) ao ponto da casa (escada ao
  norte); a **adega do saloon** (30x18) embaixo da loja do mercado.
- **Segredo:** a adega do saloon abre com a **porta secreta** (garrafas coloridas, barril e arma): quem
  resolve sai atrás do ponto do celeiro.
- **Rotas:** **Via Longa** (leste, corredor entre a loja e o muro, até o ponto do celeiro), **Meio**
  (dentro e em volta do prédio central, que divide as duas pontas) e **Túneis** (oeste, por baixo, até o
  ponto da casa). Cada ponto de objetivo tem duas entradas.
- **Nascimentos:** time 1 no norte (0, -70), time 2 no sul (0, 70). No TDM não há objetivo: os dois "pontos" (celeiro e casa) são os lugares com mais
  cobertura e loot, e ficam perto do time do norte, que defende; o do sul tem as três vias para chegar.
  O desequilíbrio de posição é de propósito e a decisão D6 trata disso. Renascimento no próprio lado.
- **Verificar:** atlas e paleta do deserto, `bunker_structure_05` em terra firme, orientação do saloon.

## 5. Classificação por modo

"bom" é o que o mapa foi desenhado para; "aceita" funciona sem ficar ruim; "não" fica fora da lista
`maps` do modo. Os modos clássicos (1v1, 2v2, 3v3, 1v1v1) hoje usam só o `arena`; liberar um mapa novo
neles é a decisão D9.

| Mapa | Tamanho | 1v1 | 2v2 | 3v3 | 1v1v1 | DM (2-4) | TDM | Gungame | Augments | Campanha |
|---|---|---|---|---|---|---|---|---|---|---|
| `arena` (já existe) | 112 e 140 | bom | bom | bom | bom | aceita | aceita | aceita | bom | não |
| Rua Sem Saída | 120 | não | aceita | não | não | **bom** | bom (2v2) | bom | não | não |
| Pátio Quadrado | 96 | **bom** | **bom** | não | bom | bom | aceita (2v2) | bom | **bom** | não |
| Estação Norte | 176x112 | não | aceita | **bom** | não | aceita | **bom** | não | não | não |
| Silo Zero | 160 | não | aceita | aceita | aceita | bom | **bom** | **bom** | não | não |
| Duas Vias | 160 | não | aceita | **bom** | não | não | **bom** | não | não | não |

A campanha (M5) usa mapas lineares e fica de fora desta tabela (decisão D4).

## 6. Fatias de entrega

Cada linha é um PR pequeno, com algo para jogar ou ver. Cada PR atualiza `ARENA.md` e `ROADMAP.md`;
toda decisão tomada vira nota em `docs/decisions/`. **O v0 é o PR 1 mais o PR 2.**

| PR | Entrega | O que dá para jogar ou ver | Depende de |
|---|---|---|---|
| 1 | `mapGen.layout` e `layoutHelpers` (espelho), leitura no `GameMap`, teste de contagem e de nascimento livre, `scripts/arena-map-svg.ts`, rota `?arenaMap=<id>` e um mapa de teste com 3 prédios | Abrir o mapa sozinho e ver a planta em SVG; **valida mapa não quadrado e estrutura em terra firme** | F2 |
| 2 | `ArenaRules.maps`, `ArenaMaps` (nascimento por lista), `setMap` e seletor do anfitrião, **Rua Sem Saída** no `dm`, no `tdm` e no Gungame, medição do tick | **v0:** duas pessoas jogam o Deathmatch no mapa novo; os outros modos seguem no `arena` | PR 1 |
| 3 | **Pátio Quadrado** e o teste de simetria (`symmetric`) | 1v1 e 2v2 num mapa curto e justo | PR 2 e D9 |
| 4 | **Silo Zero**: primeiro mapa com subterrâneo e segredos, teste de camada 1 (nascimento nunca embaixo) | Gungame e TDM com bunker e salas secretas | PR 2 |
| 5 | **Estação Norte** (túnel e retângulo) | TDM 3v3 com túnel | PR 4 |
| 6 | **Duas Vias** (paleta e atlas de deserto, assimétrico) | TDM 3v3 em três rotas | PR 4 e D6 |
| 7 | Opcionais por decisão: voto ou sorteio (D3), peça nova de segredo (D8), bots por camada (D9) | Rejogabilidade | PR 2 |

Mudança de interface e de rede (PR 2) pede o teste de ponta a ponta do `AGENTS.md`. Os PRs 3 a 6 só
adicionam um `MapDef`, a lista de nascimento e o SVG, e o teste confere o resto.

## 7. Decisões para o usuário

Nada aqui foi decidido. A coluna "Recomendação" é só a minha sugestão.

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| D1 | Quais mapas na primeira leva | (a) só o Rua Sem Saída (DM); (b) Rua Sem Saída e Pátio Quadrado (DM e 1v1/2v2); (c) os 5 | **(b)**: um mapa grande de DM e um compacto, sem subterrâneo, para validar o formato antes dos mapas com camadas |
| D2 | **Quais recriações vêm primeiro** | (a) as de Call of Duty (Rua Sem Saída e Pátio Quadrado): simples, sem subterrâneo; (b) uma de cada jogo (Rua Sem Saída, Silo Zero, Estação Norte); (c) as de Counter-Strike e Battlefield primeiro (Silo Zero, Duas Vias, Estação Norte), que mostram o subterrâneo | **(a)** na primeira leva e **Silo Zero** em seguida: o de Call of Duty é o mais barato, e o Silo Zero é o que mais mostra camadas e segredos. Estação Norte e Duas Vias só depois de validar mapa não quadrado e túnel |
| D3 | Como o mapa é escolhido no lobby | (a) o anfitrião escolhe; (b) votação dos jogadores (maioria, empate sorteia); (c) sorteio entre os mapas do modo (e a opção "aleatório" do anfitrião) | **(a)** na v0, com **"aleatório"** logo depois. Votação só se pedirem: pede mensagem nova entre convidados e mais interface |
| D4 | Mapa da campanha (M5): onde entra | (a) no M5, e o F4 entrega só o formato `layout`; (b) o F4 desenha também o mapa linear; (c) o F4 inclui um mapa de teste da campanha | **(a)**. O M5 já tem desenho e faixas de entrega próprias (PR 2 do M5 usa o `layout`) |
| D5 | Tamanho máximo do mapa | (a) até 140 (como o `arena` grande); (b) até 200 de lado, a medir; (c) até 260 | **(b)**. O `arena` tem folga e 200x200 cobre o 3v3; reduzir se o tick passar de 5 ms |
| D6 | Mapa assimétrico (Duas Vias) | (a) só simétricos; (b) assimétrico só em DM e TDM (uma rodada, lados sorteados); (c) qualquer modo | **(b)**. Em partida de uma rodada o desequilíbrio dilui no sorteio; no 1v1 e no 2v2 em rodadas, só simétrico |
| D7 | Enchimento aleatório (árvores, pedras) | (a) todos os mapas 100% fixos; (b) todos com enchimento leve; (c) por mapa | **(c)**: Pátio Quadrado e Estação Norte fixos (justiça), os de Deathmatch com enchimento leve |
| D8 | Segredos: fonte | (a) só os que o jogo tem (portas secretas, cofres, quebra-cabeças); (b) também peças novas montadas com paredes, portas e pisos que já existem (por exemplo o túnel entre os porões); (c) arte nova | **(a)** até o PR 6 e **(b)** depois. **(c) não**: pede atribuição e atlas e mexe na licença |
| D9 | Liberar os mapas novos nos modos clássicos (1v1, 2v2, 3v3, 1v1v1) e os bots no subterrâneo | Mapas: (a) só nos modos novos; (b) também no 1v1 e no 2v2 (Pátio Quadrado); (c) em todos. Bots: (a) só superfície (hoje); (b) navegação por camada (PR 7) | **Mapas (b)** depois do PR 3. **Bots (a)** até o Silo Zero e **(b)** só se o Silo Zero for o mapa mais jogado com bots (hoje o bot não desce) |
| D10 | Mapas de Gungame e segredos sem item no chão | (a) segredo só como rota (`noLoot`); (b) segredo guarda uma arma da lista; (c) Gungame fica de fora dos mapas com segredo | **(a)**: respeita a regra do M2 (nenhuma arma pula de nível) |

## 8. Licença e atribuição

- **Recriação** é planta, rota e ritmo. **Não entram** nome, arte, logos, texturas e sons dos jogos
  originais. Os mapas têm nome próprio e o `ROADMAP.md`, o lobby e o código só dizem "inspirado em".
- Os objetos usados são os do survev (GPL-3.0). Arte nova não entra nesta proposta. Se entrar (D8c),
  ela vai para `client/public/attribution.txt` no mesmo PR.
- Nenhum arquivo de mapa de terceiros é lido, importado ou convertido: os conceitos foram desenhados a
  partir do que o survev já tem.
