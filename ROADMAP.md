# Roadmap e backlog

Plano dos modos novos em cima da Arena P2P (ver `ARENA.md`). Cada item tem dependências e um
critério de pronto. Marque `[x]` ao concluir e anote o commit.

As Issues do GitHub estão ligadas: cada item **aberto** deste arquivo é uma issue, com o número `(#N)` ao lado do título. A issue é a fonte do andamento (quem pegou, em que ponto, PRs ligados) e este arquivo guarda o plano e as decisões. O que já está feito fica só em "Feito", sem issue. Item novo: abra a issue pelo template "Item do roadmap" (ou acrescente em `scripts/roadmap-to-issues.ps1`, que não duplica) e ponha o número aqui. O fluxo está em `CONTRIBUTING.md` e `AGENTS.md`.

## Feito

- [x] Arena 1v1 · 2v2 · 3v3 e 1v1v1 (free for all), P2P com o anfitrião rodando a partida
- [x] Medições: ping, caminho (LAN, direta, TURN) e kB/s por jogador; tick do anfitrião; `arenaNetStats()` no console
- [x] Versão de produção servida pelo Caddy (`Caddyfile`)
- [x] Link de convite: clicar no código copia `http://<arenaPublicUrl>/?arena=CODIGO`
- [x] Espectadores: sala cheia vira espectador, até 4 por sala
- [x] Troca de kit durante a partida (tecla K), aplicada na próxima rodada e escondida dos outros
- [x] Q1: nome acima da cabeça com opção nas configurações (ninguém / só do time / todos, padrão todos), commit c2d086f8
- [x] F2: estrutura de modos (`ArenaRules`: vitória, placar, renascimento, loadout, mapa e gás por modo, ver `ARENA.md`), commit 5db97a98
- [x] F1: renascimento no mesmo `Player` dentro da partida (`respawn: { type: "timed", delay }`, ver `ARENA.md`), commits 9e74974e e 427e49ea
- [x] M1: Deathmatch (2 a 4 jogadores) e Team Deathmatch (2 ou 3 por time) no lobby, uma rodada, 15 abates ou 8 min, renasce em 3 s, 2 s de proteção, sem gás (ver `ARENA.md`), commits 6e3c6931, 8d819e64 e f5432a18
- [x] M1: overtime quando o Deathmatch ou o Team Deathmatch termina empatado no tempo (só os empatados, sem renascer, gás fecha em cerca de 60 s, último vivo vence, ver `ARENA.md`), commit 78af7522
- [x] M2: Gungame gradual (12 armas da mais forte até a faca, 1 abate por arma, morrer para arma branca rebaixa 1 nível, equipamento fixo e sem itens no chão, 2 a 4 jogadores, 8 min com overtime, ver `ARENA.md`), commits d62cc1b7, 11af109e e 7f6ed495
- [x] M3: Augments 1v1 e Augments 2v2: entre as rodadas cada jogador escolhe 1 de 3 melhorias sorteadas só para ele (intervalo de 15 s, sem escolha sorteia uma das 3), 18 augments no catálogo v1 (12 atributos e 6 efeitos), acumulam até o limite de cada um, zeram na partida nova e os adversários não veem (ver `ARENA.md`, `docs/decisions/0008-augments.md` e `docs/design/augments-effects.md`), commits d79b9846 e f3542f17
- [x] M3b: augments como opção da sala em qualquer modo (desligado, normal ou **CAOS**, caixa de 3 estados no lobby que só o anfitrião muda), no 1v1, 2v2, 3v3, 1v1v1, Deathmatch, Team Deathmatch, Gungame e história, cada um com os seus gatilhos (intervalo, começo, abates, mortes, checkpoint), catálogo filtrado por modo (`needs`/`forbids`, `exclude` e tetos), escolha no meio da partida sem pausar, `setAugments` sem reaplicar o que o jogador já tem, efeitos de dano contra zumbis, colegas veem as escolhas na história, Gun Training no Gungame e 7 augments de caos (Glass Cannon, Executioner, Berserker, Thorns, Reload Shield, Bandoleer e Adrenal Surge); `aug1v1` e `aug2v2` removidos. Ver `ARENA.md` e `docs/decisions/0012-augments-option.md`, commits 288bfb2c, 151f37c2, ea3352d0 e 88494aa1
- [x] F3: bots de jogo (jogador sem cliente, navegação A\*, percepção, mira com erro por nível, estados patrulhar/perseguir/atacar/fugir/curar, `BotManager`), **+ bot** por time no lobby; máximo de 8 por sala e os níveis Easy/Normal/Hard são provisórios (ver `ARENA.md` e `docs/decisions/0009-bots.md`), commits 4d67dede, b8889442, 5f9d47ad e 14d44ec7
- [x] F4: mapas feitos à mão e mapa por modo: `mapGen.layout` no `MapDef`, nascimento e renascimento por lista de pontos (`ArenaMaps`), `ArenaRules.maps` no lugar de `mapName`, escolha do anfitrião no lobby (os convidados veem o mapa), teste por mapa, planta em SVG e rota `?arenaMap=<id>`; mapas **Rua Sem Saída** (Deathmatch, Team Deathmatch e Gungame) e **Pátio Quadrado** (1v1, 2v2, 1v1v1, Deathmatch e Gungame). Mapa não quadrado funciona. Praia de 12 e grama de 12 nos mapas novos (com 18 e 6 o cliente desenhava a ilha toda como areia). Ver `ARENA.md` e `docs/decisions/0010-hand-made-maps.md`, commits 2681ee62 e bbeba1aa
- [x] Repo preparado para agentes: `AGENTS.md`, `CONTRIBUTING.md` (fluxo de branches, merge com CI verde e revisão opcional), templates de PR e issue, CI em PR para dev e master, `CODEOWNERS`, `NOTICE.md`, `docs/decisions/` e script das issues, commits 9c410711, 409552df, cc5fade9, 7b3407fd, e999bc96 e 592d4c7a
- [x] D1 (fatias que não dependem da conta Cloudflare): SSDP por interface, `SignalTransport`, caminho e motivo da falha na tela, Worker + Durable Object de sinalização testado localmente, convite com segredo e aviso de versão, adaptador Trystero (plano B). O D1 inteiro continua aberto: falta a conta, o deploy, o app e o TURN (ver D1 e `docs/decisions/0013-networking.md`), PRs #20, #30, #32, #36, #37 e #39
- [x] Hospedagem em casa: o IP público é descoberto sozinho (`arenaAutoPublicUrl`) e o link de convite acompanha a troca sem reiniciar a API; a porta 3000 aberta por UPnP é renovada antes de expirar (`arenaUpnp`, desligado por padrão), sem dependência nova (ver `HOSTING.md`, `ARENA.md` e `docs/decisions/0006-home-hosting.md`), commit 87a1e156

## Fundações

Os modos novos dependem destas peças. Elas vêm primeiro porque mais de um modo usa cada uma.

### F1. Renascimento dentro da mesma partida

Decisão: o jogador renasce **no mesmo objeto `Player`** (vida, inventário, efeitos e posição
zerados), sem reconectar. Aceitamos mexer no `Player` do servidor, que é compartilhado com o modo
normal, porque o modo normal não será usado.

- Critério de pronto: um jogador morto volta a jogar no mesmo `Game`, com o kit escolhido no momento,
  num ponto de nascimento válido, sem sair da partida; o cliente não mostra a tela de fim de jogo.
- Usado por: deathmatch, gungame, campanhas, arena PvE.
- Decidido: quem está derrubado (knocked) pode ser levantado como hoje e só renasce depois de morrer
  de fato; os itens do morto caem no chão.

### F2. Estrutura de modos

Hoje `ArenaGame` tem as regras fixas (rodadas, vitória por time eliminado, kit no começo da rodada).
Os modos novos mudam a vitória (abates, objetivo), o placar, o renascimento e o loadout.

- Critério de pronto: um modo novo é criado declarando suas regras (vitória, placar, renascimento,
  loadout, mapa, gás), sem copiar `ArenaGame`; os modos atuais continuam passando nos testes.
- Usado por: todos os modos novos.

### F3. Bots (pendências: #21)

A opção `bot` do servidor só serve para teste de carga, e a pasta `bot/` é um bot do Discord: não há
IA de jogo. Os bots precisam ser feitos do zero.

- Peças: jogador sem cliente (o `Player` hoje exige um `Client`), navegação pelo mapa desviando de
  obstáculos, percepção (ver inimigos e itens), mira e tiro com erro ajustável, estados de
  comportamento (patrulhar, perseguir, atacar, fugir, curar).
- Os bots rodam no worker do anfitrião: medir o tick (`arenaNetStats()`) com 1, 5 e 20 bots.
- Critério de pronto: numa sala de arena, o anfitrião adiciona bots num time; eles andam, atiram e
  morrem; o tick com o número alvo de bots fica abaixo do limite definido.
- Usado por: arena PvE, campanhas, e para completar times em qualquer modo.
- Decidido na implementação (nota `docs/decisions/0009-bots.md`, seção "Bots" do `ARENA.md`): o
  bot é um `Player` com um `BotClient` que descarta as mensagens (o `Player` compartilhado não
  muda) e joga mandando o mesmo `InputMsg` de um cliente; navegação por grade de ocupação com A\*;
  percepção só do que um jogador veria; estados `patrol`, `chase`, `attack`, `flee` e `heal`;
  `BotManager` (`add`, `remove`, `sleep`, `wake`, `count`) como API para o PvE e as campanhas, com
  revezamento da decisão entre os ticks e bot que só bate (`meleeOnly`). Lobby: **+ bot** por time,
  **✕** para tirar, seletor de nível; bots contam no time, renascem e aparecem no placar.
- Medido (motor, 100 tps, orçamento 10 ms): 1 bot 0,06 ms por tick, 5 bots 0,37 ms, 20 bots
  2,7 ms (a IA são 0,04 ms disso). No navegador (anfitrião, Edge headless): 0,2 a 0,5 ms com 1 a 5
  bots. Detalhes na nota 0009.
- Em aberto (decisão do usuário): quantos bots ao mesmo tempo e quais níveis de dificuldade. Valores
  **provisórios**, fáceis de trocar em `client/src/arena/arenaBots.ts`: no máximo 8 bots por sala e
  três níveis (Easy, Normal, Hard), padrão Normal.
- Fica para o M4 e o M5: vida máxima e multiplicadores de dano e de velocidade por bot (pedem campos
  no `Player`), bots em um time além de `teamCount` sem lotar o grupo, granadas, reanimar
  companheiros e medir o kB/s por convidado com bots à vista.

### F4. Mapas desenhados e mapas por modo (próximos mapas: #22)

Hoje todos os modos usam o mesmo mapa pequeno `arena`, gerado. A ideia é desenhar mapas próprios,
alguns inspirados em mapas famosos (por exemplo um mapa no estilo do Nuketown, do Call of Duty, que é
ótimo para Deathmatch), e classificar cada mapa pelos modos em que ele funciona.

- Direção do usuário: mapas **envolventes e ricos em detalhes**, usando o máximo do que o jogo original já tem
  (construções, subterrâneo em camadas e bunkers, salas com segredos), com recriações inspiradas em mapas de
  Counter-Strike, Call of Duty e Battlefield, cada mapa classificado pelos modos em que funciona.
- Peças: formato para mapa feito à mão (posições fixas de construções, obstáculos, coberturas e pontos
  de nascimento por time) em cima de `shared/defs/mapDefs.ts`; ferramenta ou fluxo simples para
  desenhar e testar um mapa; cada modo declara em `ArenaRules` a lista de mapas que aceita (no lugar
  de um `mapName` fixo); escolha do mapa no lobby.
- Critério de pronto: pelo menos um mapa desenhado jogável no Deathmatch; o lobby só oferece os mapas
  aceitos pelo modo escolhido; os modos atuais continuam com o mapa `arena`.
- Usado por: todos os modos; as campanhas (M5) precisam de mapas lineares (ver
  `docs/design/m5-campaigns.md`).
- Cuidado: "inspirado em" é a planta e o ritmo do mapa; nome, arte e marcas do original não entram
  (são de terceiros).
- Desenho: `docs/design/f4-maps.md`. Decisões (nota 0010): primeira leva com **Rua Sem Saída** (Deathmatch,
  Team Deathmatch e Gungame) e **Pátio Quadrado** (1v1, 2v2, 1v1v1, Deathmatch e Gungame); o **anfitrião
  escolhe** o mapa no lobby (a opção "aleatório" pode vir depois); o mapa da campanha fica no M5; tamanho
  até 200 de lado, medindo o tick; enchimento aleatório por mapa (Pátio Quadrado 100% fixo, Rua Sem Saída
  leve); segredos só com o que o jogo já tem; mapas novos podem entrar no 1v1 e no 2v2 clássicos (Pátio
  Quadrado); bots só na superfície; Gungame sem item em segredo (`noLoot`). Os modos atuais seguem com `arena`
  como padrão.
- Feito (PR 1, formato e Rua Sem Saída): `mapGen.layout` (e `layoutHelpers.withRotations`), nascimento e
  renascimento por lista de pontos (`client/src/arena/arenaMaps.ts`), `ArenaRules.maps` no lugar de `mapName`,
  seletor de mapa do anfitrião no lobby (os convidados veem o escolhido), teste por mapa
  (`tests/src/arenaMaps.test.ts`), planta em SVG (`scripts/arena-map-svg.ts`, `docs/maps/`), rota de
  desenvolvimento `?arenaMap=<id>&bots=N` e o mapa **Rua Sem Saída** (150x130, duas mansões frente a frente).
  Medido no Edge headless com anfitrião, convidado e 2 bots: tick médio 0,33 ms. Mapa não quadrado funciona.
- Feito (PR 2, Pátio Quadrado): 100x100 jogáveis, rotação de 90 graus (o teste confere), 100% fixo (sem enchimento), sem
  subterrâneo nem segredo, 4 cantos de nascimento com 2 pontos cada. Liberado no 1v1, 2v2, 1v1v1, Deathmatch e
  Gungame; Team Deathmatch, 3v3 e Augments seguem só com `arena`. Medido: tick médio 0,17 ms.
- Fica para depois: Silo Zero, Estação Norte e Duas Vias, sorteio ("aleatório") e votação do mapa, peças novas
  de segredo e bots no subterrâneo.

## Modos

### M1. Deathmatch e Team Deathmatch

Renascimento liberado; vence quem chegar a N abates ou tiver mais abates quando o tempo acabar.
São dois modos separados no lobby: **Deathmatch** (todos contra todos) e **Team Deathmatch** (em
times, os abates do time somam).

- Depende de: F1, F2.
- Decidido: 15 abates vencem; tempo máximo de 8 minutos; renasce após 3 s; 2 s sem levar dano ao
  nascer; o gás não fecha.
- Decidido: empate no topo quando o tempo acaba vai para **overtime** (nota
  `docs/decisions/0005-deathmatch-overtime.md`): ficam só os empatados (no Team Deathmatch, os times
  empatados inteiros) e os outros viram espectadores; ninguém renasce (os empatados que esperavam
  voltam uma última vez, todos começam com vida cheia e o kit); o gás começa a fechar e leva cerca
  de 60 s para fechar tudo; o último vivo (ou time vivo) vence e os abates do overtime não decidem;
  se todos morrerem juntos é empate; o HUD mostra "OVERTIME" no lugar do tempo.
- Decidido na implementação: partida de uma rodada só; Deathmatch aceita 2 a 4 jogadores e Team Deathmatch 2 ou 3 por time (iguais); abate no
  próprio time não conta; a proteção ao nascer aparece com as partículas azuis que o cliente já
  tem (sem campo novo na rede); placar de abates e tempo restante no HUD.

### M2. Gungame gradual

Cada abate troca a arma do jogador pela próxima de uma lista; vence quem fizer o abate com a última.

- Depende de: F1, F2.
- Decidido: 12 armas, das mais fortes até a faca no fim (`GUNGAME_WEAPONS` em `arenaRules.ts`, fácil de
  editar): SCAR-H, AK-47, M4A1-S, MP5, Vector, SPAS-12, M870, MP220, DEagle 50, M1911, M9 e a faca
  (`bowie`); o abate com a faca vence. 1 abate por arma. Morrer não rebaixa; morrer para arma branca
  (melee, inclusive os punhos) rebaixa 1 nível, nunca abaixo do primeiro. Colete, capacete, mochila e
  cura fixos e iguais para todos (`GUNGAME_GEAR`: nível 2, luneta 2x, 10 bandagens, 1 kit de saúde, 2
  refrigerantes); o kit do lobby não vale. Sem itens no chão (`noLoot`): o morto não larga nada e
  ninguém pega nem larga itens, então nenhuma arma pula nível. Cada um por si, 2 a 4 jogadores; renasce
  em 3 s com 2 s de proteção; sem gás. A arma nova entra na hora do abate, carregada e com munição.
  Placar na tela com o nível ("7/12") e a arma de cada jogador, KNIFE em destaque para quem está na faca.
- Decidido por bom senso: tempo máximo de 8 min (o do Deathmatch); ao acabar, vence o maior nível; empate
  no topo vai para o overtime do Deathmatch (os níveis não mudam nele). Nota
  `docs/decisions/0007-gungame-rules.md`.

### M3. Augments estilo roguelike

Entre as rodadas, cada jogador escolhe 1 de 3 melhorias que se acumulam durante a partida.

- Depende de: F2. Pode usar o renascimento (F1), mas também funciona por rodadas, como a Arena atual.
- Decidido: a escolha aparece **entre as rodadas**: cada jogador recebe 3 opções sorteadas só para ele,
  escolhe 1 e a escolha vale na rodada seguinte, somando com as anteriores; uma partida nova zera. Os
  **adversários não veem** os augments (nem os colegas): as opções e as escolhas ficam no anfitrião e
  cada jogador recebe só as suas. **Sem raridades.** Catálogo v1 com 18 augments (12 atributos e 6
  efeitos, em `client/src/arena/augments.ts`, fácil de editar; lista no `ARENA.md`): Thick Skin,
  Blast Ward, Fleet Foot, Adrenaline Rush, Quick Hands, Field Medic, SMG, Rifle e Shotgun Training,
  Supply Cache, Grenadier, Regeneration, Vampirism, Frostbite, Incendiary Rounds, Bloodlust, Death
  Blast e Second Wind. Os efeitos que o motor já tem e as ideias que ficaram para depois estão em
  `docs/design/augments-effects.md`.
- Decidido por bom senso: dois modos novos, **Augments 1v1** e **Augments 2v2** (`aug1v1` e
  `aug2v2`), que são o 1v1 e o 2v2 com `augments: true` em `ArenaRules` (mais simples que um seletor
  no lobby: os modos clássicos ficam iguais); intervalo de **15 s** (era 6 s) e, se o jogador não
  escolher a tempo, sai uma das 3 opções ao acaso; o mesmo augment pode repetir até um limite (1 a 3
  vezes); sem vida máxima maior (o jogo limita a 100), no lugar vieram Thick Skin e Regeneration. Nota
  `docs/decisions/0008-augments.md`.

### M3b. Augments em qualquer modo

Antes os augments só existiam nos modos `aug1v1` e `aug2v2`, hoje removidos (o equivalente é o 1v1 e o 2v2
com a opção ligada).

- **Aprovado pelo usuário** (nota `docs/decisions/0012-augments-option.md`): o modelo, os gatilhos e a tabela
  por modo do desenho, com os valores iniciais (a afinar no playtest), D3 a D11 e D13. Mudanças: `aug1v1` e
  `aug2v2` somem de vez, o seletor é uma caixa de 3 estados no lobby (ligado, **CAOS** em vermelho, desligado)
  e o Caos entra já com os 7 augments baratos (C1 a C7); Wildfire, Phoenix e Dash ficam para depois.
- Entregue em 4 PRs (issue #23): 1) opção da sala, seletor e remoção de `aug1v1`/`aug2v2` (#31);
  2) gatilhos de começo, abates e mortes no Deathmatch, Team Deathmatch e Gungame (#33); 3) história,
  checkpoints e efeitos contra zumbis (#35); 4) Caos com C1 a C7 (#38). Os valores são os iniciais do desenho,
  a afinar no playtest. Ficam para depois: Wildfire, Phoenix e Dash (C8 a C10), Quick Respawn e Helping Hand
  (D14, que o usuário não decidiu).

- Direção do usuário: os augments viram uma **opção que o dono da sala liga ou desliga em qualquer modo**.
  **Cada modo tem as próprias regras de quando e quantos augments** o jogador recebe, adequadas ao formato:
  num modo em que cada jogador tem uma vida só, ganhar alguns augments **só no começo**; no **modo história**,
  ganhar uma quantidade de augments **nos safepoints/checkpoints** do mapa. O **conjunto de augments se adapta
  ao tipo de jogo** para não quebrar nada (por exemplo, o Gungame não pode ter augment que dê arma ou munição
  que pule nível; augment de renascimento não faz sentido onde não há renascimento) **ou para dar mais caos**
  à partida (um modo "caos" opcional, com augments mais fortes e estranhos).
- Desenho: `docs/design/augments-modes.md` (aprovado com as mudanças acima). Traz o modelo, a tabela por modo, a
  compatibilidade dos 18 augments e os 10 augments de caos, segredo, bots e as decisões D1 a D14.

### M4. Arena PvE (#25)

Os jogadores contra bots, em ondas ou rodadas.

- Depende de: F2, F3.
- Em aberto: ondas crescentes ou rodadas fixas; dificuldade conforme o número de jogadores.

### M5. Campanhas estilo Left 4 Dead (#26)

Grupo cooperativo atravessa um mapa até um ponto de chegada, contra hordas de bots, com eventos
e um final.

- Depende de: F1, F2, F3 (com hordas), mapas novos e um sistema de objetivos.
- Item grande: precisa de desenho próprio antes de começar (mapas, tipos de inimigo, diretor de
  hordas, pontos de salvamento, regras de reanimação e de derrota).
- Desenho proposto: `docs/design/m5-campaigns.md`, aguardando aprovação.
- Primeira missão (zombie supply run) entrou pelo modo história do Gabriel, PR #15. Cobre uma parte
  do M5 (modo no lobby, 1 a 4 jogadores, objetivos de chegar e de ficar na zona, zumbis, hordas); faltam
  mapa em faixa e `mapGen.layout`, checkpoints, diretor de hordas, tanque e especiais, e usar os
  bots do F3. O quadro do que cobre e do que falta está em `STORY.md` (seção "Relação com o M5"). Ela
  não decide nada do desenho acima. O M5 **não** está feito.

## Qualidade de vida

### Q1. Nome acima da cabeça com opção para ligar e desligar

Hoje o jogo só mostra o nome de quem é do seu time (`client/src/objects/player.ts`, `nameText`).

- Critério de pronto: uma opção nas configurações, salva no navegador, escolhe entre ver nomes de
  ninguém, só do time ou de todos; vale em todos os modos.
- Depende de: nada. Só mexe no cliente.
- Em aberto: o padrão de cada modo (por exemplo, todos no free for all).

### Q2. Loadouts personalizados (#28)

Hoje o jogador escolhe 1 de 4 kits fixos (`ArenaKits` em `client/src/arena/arenaTypes.ts`). A ideia é cada
jogador montar e guardar os seus próprios conjuntos e escolher qual usar na sala.

- **Situação: depois** (não é para agora). Só entra na fila depois que os modos e os mapas estiverem estáveis.
- Peças: tela para montar o conjunto (armas, armadura, cura, mira) com a lista de itens permitidos; salvar e
  carregar vários conjuntos; escolha do conjunto na sala (no lugar do kit de hoje); cada modo declara em
  `ArenaRules` se aceita loadout próprio (`loadout` já é por modo; falta o campo que diz sim ou não).
  Exemplo: o Gungame **não aceita** (a arma vem do nível, `GUNGAME_WEAPONS`).
- Critério de pronto: o jogador monta e salva pelo menos 2 conjuntos, escolhe um na sala, e o anfitrião
  valida o conjunto antes da partida (nada fora da lista, nada acima do limite do modo); o modo que não
  aceita mostra o motivo e usa o loadout fixo dele; os modos atuais continuam passando nos testes.
- Depende de: F2 (feito). Mexe no lobby e no anfitrião (que valida e entrega o conjunto escolhido).
- Em aberto (decisão do usuário): onde salvar (no navegador, como o Q1, ou numa conta); limites de poder por
  modo para não desequilibrar (por exemplo, sem lançador nem arma de elite fora do kit, ou "pontos" por
  item); quantos conjuntos por jogador.

## Backlog técnico

- [x] Ready perdido: quem entra e clica em Ready antes de o canal com o anfitrião abrir ficava como
  "não pronto" (o clique era descartado). Decisão: o convidado guarda as mensagens de controle
  pedidas antes do `open` (a última de cada tipo, na ordem pedida) e as envia depois do `hello`;
  o botão mostra "connecting..." e guarda o clique. PR #6, commit 84de4753
- [ ] TURN para redes com NAT restritivo (adiado: hoje só o STUN do Google), #27

## Distribuição

### D1. App Windows portátil e conexão sem configuração (#24)

Objetivo: quem abre o executável já vê o lobby e fica pronto para receber conexões, igual para qualquer pessoa, com o menor
custo e a maior segurança. O app descobre e mostra o convite, com botão de copiar. Hoje os amigos entram por
`http://<IP público>:3000` (UPnP no roteador) e a abertura expira.

Situação: **decidido e em andamento**. O desenho (`docs/design/networking.md`) foi aprovado e a decisão está em
`docs/decisions/0013-networking.md`. As fatias que não dependem da conta Cloudflare já têm código; falta a conta (e o
deploy), o app (PWA, depois Tauri) e a medição de TURN.

- Decidido: caminho principal **E** (cliente estático + sinalização mínima em Cloudflare Workers com Durable Objects +
  STUN); plano B **D** (adaptador Trystero atrás da mesma interface); **A** (servidor local + UPnP) fica como modo
  avançado. Conta Cloudflare nova do projeto, com os dois admins. App: PWA primeiro, Tauri só se pedirem o `.exe`; o
  convidado não precisa de `.exe`. TURN: começar sem e ligar o da Cloudflare se aparecer falha real (#27). Convite com
  código maior e segredo no link. Assinatura de código (só se houver `.exe`): SignPath.
- Entrou (PRs para a `dev`):
  - [x] SSDP por interface em `server/src/api/upnp.ts` (o multicast saía pela interface errada): PR #20. A busca de
    leitura nesta casa agora acha o roteador (192.168.15.1, MiniUPnPd).
  - [x] `SignalTransport` no cliente (`client/src/arena/signal/`), com `HttpSignalTransport` (servidor local): PR #30.
  - [x] Lobby mostra o transporte de sinalização e, quando o WebRTC falha, o motivo provável (sem srflx, rede fechada,
    precisa de TURN); `arenaNetStats()` mostra os candidatos ICE: PR #32.
  - [x] Worker + Durable Object de sinalização em `workers/signal/` (limites, CORS por origem, expiração de sala),
    `WorkerSignalTransport`, seletor `?signal=http|worker|trystero` e a seção "Signaling on Cloudflare" do `HOSTING.md`:
    PR #36. Testado só localmente (`wrangler dev` e Miniflare).
  - [x] Convite com código de 8 caracteres (CSPRNG), segredo no `#` do link (o servidor só vê o hash) e aviso de versão
    diferente entre cliente e anfitrião, nos transportes http e worker: PR #37.
  - [x] Adaptador Trystero (`TrysteroSignalTransport`, plano B), carregado sob demanda, com relays públicos do Nostr ou
    um relay próprio (`@trystero-p2p/ws-relay`): PR #39.
- Espera a conta Cloudflare: criar a conta, `wrangler deploy` do Worker, trocar `ALLOWED_ORIGINS`, publicar o cliente
  estático (Cloudflare Pages) com `VITE_ARENA_SIGNAL_URL` (passo a passo na seção "Signaling on Cloudflare" do `HOSTING.md`).
  Sem isso o padrão continua sendo o servidor local (`http`).
- Falta: cliente que funciona sem `/api` (hoje chama `/api/site_info`), PWA com `?autohost=1` e botão de copiar o convite,
  Tauri (só se pedirem o `.exe`), TURN (#27), diagnóstico de conexão com teste de STUN.
- O item "TURN para redes com NAT restritivo" do backlog técnico (#27) continua aberto: liga só se a medição de `ice` e
  `paths` em `arenaNetStats()` mostrar falha real.
- Critério de pronto (depois da decisão): um anfitrião abre o app, copia o convite e um convidado de outra rede entra pelo
  navegador sem ninguém mexer em roteador ou firewall.

## Ordem sugerida

Já feitos: Q1, F2, F1, M1, M2, M3, F3 e F4 (ver "Feito"). O que falta, nesta ordem:

1. M4, arena PvE (#25): o menor modo com bots, e o F3 já está pronto.
2. M5, campanhas (#26): por último, depende de tudo e precisa de desenho próprio. Já pode usar o `mapGen.layout`
   do F4 (opção B de `docs/design/m5-campaigns.md`).
3. Q2, loadouts personalizados (#28): depois, quando os modos e os mapas estiverem estáveis.
