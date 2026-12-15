# 0010. Mapas feitos à mão e mapa por modo

- Data: 2026-12-15 (item F4 do `ROADMAP.md`)
- Situação: aceita. Segue o desenho `docs/design/f4-maps.md`, com as recomendações da seção 7
  aprovadas pelo usuário.

## Contexto

Todos os modos usavam o mapa `arena`, gerado ao acaso (cobertura sorteada, sem prédios). O F4 pede mapas
desenhados, envolventes, com o que o jogo já tem (prédios, subterrâneo), e cada modo dizendo quais mapas
aceita. A campanha (M5) vai precisar do mesmo formato de mapa fixo.

## Decisão

- **Formato: `mapGen.layout`** no `MapDef`, uma lista de `{ type, pos, ori?, layer?, scale? }` com a
  posição em unidades a partir do centro. `GameMap.generateObjects` a lê antes de `fixedSpawns` e
  `densitySpawns` e chama o `genAuto` de sempre, que já registra os limites na grade, então o enchimento
  sorteado desvia dos objetos fixos. `ori` e `scale` sem valor valem 0 e 1 (nunca sorteados). Vale qualquer
  objeto de `mapObjects`. O campo é opcional: sem ele nada muda nos mapas de hoje. O M5 usa o mesmo campo.
- **`layoutHelpers.withRotations`** escreve metade (ou um quarto) de um mapa simétrico e gira as cópias, para
  a simetria não depender do olho.
- **Nascimento por lista** (`client/src/arena/arenaMaps.ts`, `ArenaMaps`): pontos a partir do centro, com
  `team` ou sem time. Quem começa a rodada usa os pontos do seu time, depois os sem time, depois os outros,
  sempre o mais longe dos inimigos. Quem renasce usa o ponto livre mais longe do inimigo vivo mais próximo
  (se ficar a menos de `minSpawnRad`, vale qualquer ponto). Um ponto tomado pelo enchimento usa o lugar livre
  mais perto, até 4 unidades. Mapa sem lista (o `arena`) segue o código antigo, sem mudança.
- **`ArenaRules.maps: MapDefKey[]`** no lugar de `mapName`: o primeiro é o padrão. Os modos de hoje ficam
  com `["arena"]`; Deathmatch, Team Deathmatch e Gungame aceitam `["arena", "rua_sem_saida"]`. `arena` segue
  como padrão em todos.
- **Lobby**: `ArenaLobbyState.map`. **O anfitrião escolhe** (`ArenaHostSession.setMap`), os convidados veem
  o mapa escolhido. O lobby só lista os mapas do modo; trocar para um modo que não aceita o mapa volta ao
  padrão do modo. A opção "aleatório" fica para depois. Não há mensagem nova de convidado para anfitrião:
  quem não é o anfitrião não pode mudar o mapa.
- **Primeira leva** (D1): Rua Sem Saída e Pátio Quadrado. Estação Norte, Silo Zero
  e Duas Vias ficam para depois; o mapa da campanha fica no M5 (D4).
- **Rua Sem Saída** (inspirada em Nuketown, Call of Duty; só planta, rotas e ritmo): 150x130 jogáveis, duas
  mansões frente a frente (simetria de ponto: metade escrita, metade girada 180 graus), duas casas, dois
  bunkers `bunker_structure_03`, galpões, contêineres como ônibus, carros de caixas e barris e um fim de rua
  fechado por contêineres e sacos de areia. O porão de cada mansão e os dois bunkers dão o subterrâneo.
  Enchimento leve (árvores, arbustos, pedras, caixas, barris) em volta do que é fixo (D7).
- **Pátio Quadrado** (inspirado em Shipment, Call of Duty; só planta, rotas e ritmo): 100x100 jogáveis, um
  lado escrito uma vez e girado 4 vezes (`symmetry: 4`, o teste confere o `layout` e os pontos), contêineres
  em catavento no centro e no meio de cada borda, sacos de areia que protegem cada canto, caixas, pedras,
  ouriços, lenha e arbustos. 100% fixo (sem enchimento, D7), sem subterrâneo nem segredo. Quatro cantos de
  nascimento com 2 pontos cada. Liberado no 1v1, 2v2, 1v1v1, Deathmatch e Gungame (D9: o 1v1 e o 2v2
  clássicos escolhem entre `arena` e Pátio Quadrado). Team Deathmatch, 3v3 e Augments seguem só com o `arena`.
- **Sem arte nova nem segredo novo** (D8, D10): só peças que o jogo já tem. Esta leva não traz sala secreta.
- **Tamanho** (D5): até 200 de lado, medindo o tick. Rua Sem Saída no Edge headless (anfitrião, 1 convidado
  e 2 bots): tick médio 0,33 a 0,37 ms, máximo de 8,4 a 9,7 ms (picos isolados), 100 tps; sozinho com 2 bots,
  0,32 a 0,39 ms. Pátio Quadrado: 1v1 com convidado, 0,17 ms; Deathmatch com convidado e 2 bots, 0,32 ms
  (pico de 17 ms uma vez). O `arena` fica entre 0,2 e 0,5 ms (nota 0009). Fica longe do teto de 5 ms
  proposto no desenho, então 200 de lado segue como limite.
- **Mapa não quadrado** (risco 2.7): funciona. `baseWidth` 150 e `baseHeight` 130 geram terreno, praia e
  minimapa certos. Achado: com a praia de 18 e a grama de 6 do `arena`, o contorno da grama (os
  pontos da costa puxados para o centro, `generateTerrain`) sai do contorno da costa em quase toda
  semente (medido em 400 sementes por tamanho) e o cliente desenha a ilha toda como areia. Os mapas
  novos usam **praia 12 e grama 12** (a mesma área jogável de 24), o que deixa a grama dentro da costa em todas as sementes; o
  teste confere 200 por mapa. É o mesmo ajuste do fix do Gabriel no `arena` (b03698b7, ainda fora da `dev`), então
  os dois valores batem quando ele entrar.
- **Bots** (D9): continuam só na superfície; no subterrâneo ficam parados.
- **Ferramentas de revisão**: `scripts/arena-map-svg.ts` desenha a planta em SVG (`docs/maps/<id>.svg`),
  `tests/src/arenaMaps.test.ts` confere objetos, sobreposição, pontos de nascimento livres e caminhos entre
  eles, e a rota de desenvolvimento `?arenaMap=<id>&bots=N` abre o mapa sozinho (modo `training`, escondido
  do lobby, só com `import.meta.env.DEV`).

## Consequências

- Um mapa novo é um `MapDef` com `layout`, uma entrada em `ArenaMaps`, os modos que o aceitam em
  `ArenaRules.maps` e a planta em SVG no PR. O teste confere o resto.
- O jogo base muda em 11 linhas de `map.ts` (a leitura do `layout`), sem efeito nos mapas sem o campo.
- Todo mapa novo traz uma nova carga de teste: o enchimento sorteado muda a cada partida, então o teste
  gera o mapa seis vezes.
- `ArenaMode` ganha `training`, que só existe no desenvolvimento e não entra em `ArenaModes` (o lobby).
