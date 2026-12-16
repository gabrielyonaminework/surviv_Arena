# M3b. Augments em qualquer modo: desenho

- Situação: **aprovado com mudanças** (nota `docs/decisions/0012-augments-option.md`). O usuário aprovou o
  modelo, os gatilhos, a tabela por modo e D3 a D11 e D13, e mudou: `aug1v1` e `aug2v2` somem de vez (sem
  apelidos), o seletor é uma caixa de 3 estados (ligado, CAOS, desligado) e o Caos entra já com C1 a C7.
  O texto abaixo é o desenho original; onde difere, vale a nota 0012.
- Item do roadmap: M3b, subitem do M3 em `ROADMAP.md`. Depende de F2 e F1 (feitos). A parte da
  história depende do modo história (PR #15, feito) e, para checkpoints de verdade, do M5.
- Como ler: as seções 1 a 6 descrevem a proposta. A seção 7 lista o que **só o usuário decide**;
  cada linha traz a recomendação, mas nada vale até a pessoa responder. Depois da resposta, as
  decisões viram uma nota em `docs/decisions/` (próximo número livre) e o `ROADMAP.md` é atualizado.
- Todo número de jogo aqui (quantidades, tempos, tetos, valores dos augments novos) é **valor inicial
  para afinar no playtest**. O que descreve o código foi lido em `augments.ts`, `augmentEffects.ts`,
  `arenaRules.ts`, `arenaSession.ts`, `arenaGame.ts` e `storyGame.ts` na `dev` (base `baff0640`).
- Base: `docs/decisions/0008-augments.md` (M3), `docs/design/augments-effects.md` (efeitos e o que o
  motor tem) e `docs/design/m5-campaigns.md` (checkpoints).

## Resumo em uma página

| Peça | Proposta |
|---|---|
| Direção do usuário | Augments são uma **opção que o dono da sala liga ou desliga em qualquer modo**. Cada modo diz **quando e quantos** (uma vida: no começo; história: nos checkpoints). O catálogo se adapta ao modo, e há um perfil "caos" opcional |
| Regras | `ArenaRules.augments` deixa de ser `boolean` e vira um objeto: **gatilhos** (começo, intervalo, a cada N abates, a cada N mortes, checkpoint), quantidade, opções, tempo, filtro do catálogo, tetos e o que o caos muda |
| Lobby | Um seletor do anfitrião: **Augments: Off / Normal / Chaos** (padrão Off). Os convidados veem a opção (é pública); o conteúdo continua secreto |
| Migração | `aug1v1` e `aug2v2` viram 1v1 e 2v2 com "Normal". Os ids antigos ficam como apelidos por um PR e depois saem. Nada salvo muda |
| Catálogo | Cada augment ganha etiquetas (`needs`/`forbids`). O filtro vem das regras do modo (renasce? tem níveis? tem loot? é PvE?), então um modo novo já nasce certo |
| Caos | 10 augments mais fortes ou estranhos (7 baratos, 1 entre barato e médio, 1 médio, 1 que pede peça nova), mais escolhas e tetos maiores, e algumas exclusões de equilíbrio caem |
| Segredo | Igual a hoje: tudo no anfitrião, cada jogador só recebe o seu. Escolhas no meio da partida usam a mesma mensagem `augments`, só para o dono |
| Entrega | 7 PRs pequenos. O primeiro já liga a opção no 1v1, 2v2, 3v3 e 1v1v1 |

## 0. O que o código faz hoje (e muda o desenho)

Lido na `dev`. Cada linha é uma restrição que a proposta precisa respeitar.

| Fato | Onde | Consequência |
|---|---|---|
| `ArenaRules.augments` é `boolean`; os modos `aug1v1`/`aug2v2` são `classicRules` com ele ligado e `intermission: 15` | `arenaRules.ts` (`augmentRules`) | Vira objeto. Os dois modos viram o 1v1 e o 2v2 com a opção ligada |
| A única hora de escolher é o **intervalo entre rodadas**; só existe em modo com `roundsToWin > 1` | `arenaSession.ts` (`onRoundOver`: `draft.offer`, `roundTimeout`) | Deathmatch, Team Deathmatch, Gungame e História têm **uma rodada só**: hoje não teriam nenhuma escolha. Precisam de gatilhos novos |
| As escolhas viajam ao worker **no começo da rodada** (`ArenaRoundPlayer.augments`) | `arenaTypes.ts`, `arenaSession.ts` (`startRound`) | Escolha no meio da partida pede mensagem nova ao worker, no molde de `setKit` |
| `applyAugments` **substitui** o estado do jogador (zera `windLeft`, queima, última explosão) e soma os itens do começo da rodada | `augmentEffects.ts` | Para dar 1 augment no meio da vida, falta um `grantAugment` que soma só o novo, sem reaplicar o resto |
| O `loadout` do Gungame (`giveGungameLoadout`) **não chama** `applyAugments`; só o `giveAugmentKit` chama | `arenaRules.ts` | Gungame com augments pede um `loadout` que junta os dois |
| O gancho de dano é instalado **no alvo** (`player.damage` de quem recebeu um loadout com augments) e lê o estado de quem causou o dano | `augmentEffects.ts` (`hookPlayer`) | **Zumbi não tem gancho**: no modo história, o bônus de dano, o roubo de vida, a lentidão, o fogo e o Death Blast **não funcionam contra zumbi** hoje. Precisa registrar os zumbis (peça nova, pequena) |
| Bots entram na lista do sorteio: o anfitrião sorteia as 3 opções deles e `autoPick` escolhe uma ao acaso antes da rodada | `arenaSession.ts` (`draft.offer(players)`, `startRound`) | Bots **já recebem augments** (aleatórios) e o efeito vale porque passam pelo `loadout`. Basta manter |
| Um abate em time conta quando o inimigo cai (`downed`); explosão de colega não machuca colega (`Player.damage` ignora fogo amigo) | `augmentEffects.ts`, `player.ts` | Death Blast e afins são seguros no 2v2, no Team Deathmatch e na história |
| `getArenaRules(mode)` tem cerca de 35 usos (sessão, UI, testes) | busca no repositório | A opção da sala entra como segundo argumento opcional (`getArenaRules(mode, augments)`), sem mudar os usos que não ligam augments |
| `aug1v1` aparece em `ArenaMode`, `ArenaModes`, rótulos, tamanhos e em `tests/src/augments.test.ts` e `arena.test.ts` | busca no repositório | A migração precisa mexer nesses pontos. Nada é salvo em disco com o id do modo (só o kit vai para o `localStorage`) |

## 1. Modelo

### 1.1 O que o dono da sala escolhe

No lobby, ao lado do mapa, só o anfitrião e só antes de começar:

| Opção | Efeito |
|---|---|
| **Off** (padrão) | O modo é o de hoje, sem augments |
| **Normal** | Usa as regras de augments do modo (seção 2) e o catálogo filtrado para ele |
| **Chaos** | Mesmas regras com mais escolhas, tetos maiores e o catálogo de caos (seção 3.3). Entra depois (PR 5) |

- A opção vale para a partida e aparece para todos no lobby (`ArenaLobbyState.augments`). Só o
  **conteúdo** das escolhas é secreto (seção 4). Saber que a sala tem augments não entrega nada.
- Modo que não aceita augments (`training`, só de desenvolvimento) não mostra o seletor.
- Mudar o modo no lobby mantém a opção. Mudar a opção refaz o cálculo das regras na hora de iniciar.

### 1.2 Como fica em `ArenaRules` (rascunho em TypeScript)

```ts
type AugmentProfile = "normal" | "chaos";
/** a opção da sala: o que o anfitrião escolhe no lobby */
type AugmentRoomOption = "off" | AugmentProfile;

/** Quando uma escolha é oferecida */
type AugmentTrigger =
    /** antes da 1ª rodada: janela de escolha antes da contagem (usa a fase "intermission", rodada 0) */
    | { on: "start"; picks: number }
    /** entre as rodadas (como hoje); só existe com roundsToWin > 1 */
    | { on: "intermission"; picks: number }
    /** a cada `every` abates contra outros times; `scope` diz quem conta (o jogador ou o time) */
    | { on: "kills"; every: number; picks: number; scope: "player" | "team"; max?: number }
    /** a cada `every` mortes do jogador (ajuda quem está perdendo); a escolha fica aberta ao renascer */
    | { on: "deaths"; every: number; picks: number; max?: number }
    /** ao cumprir um checkpoint do mapa (na história: um passo da missão, depois o checkpoint do M5) */
    | { on: "checkpoint"; picks: number };

interface ArenaAugmentRules {
    triggers: AugmentTrigger[];
    /** opções por escolha (hoje 3) */
    offerSize: number;
    /** segundos para escolher; sem valor = a escolha fica aberta até o próximo gatilho ou o fim */
    chooseSeconds?: number;
    /** quem não escolhe a tempo: "random" (uma das opções, como hoje) */
    onTimeout: "random";
    /** teto de escolhas por jogador na partida inteira (rede de segurança) */
    maxPicks: number;
    /** teto de níveis por augment neste modo, vale se for menor que o `max` do catálogo */
    caps?: Partial<Record<AugmentId, number>>;
    /** augments fora do catálogo neste modo por **equilíbrio** (caem no caos). Os que quebram o modo saem pelas etiquetas, sempre */
    exclude?: AugmentId[];
    /** colegas de time veem os augments uns dos outros (só faz sentido no co-op) */
    teamSees?: boolean;
    /** o que o perfil caos muda neste modo; o que não está aqui fica igual ao normal */
    chaos?: Partial<Omit<ArenaAugmentRules, "chaos">> & { exclude?: AugmentId[] };
}

interface ArenaRules {
    // ...campos de hoje...
    /** o modo aceita augments e diz como. undefined: o modo não tem (o seletor some) */
    augments?: ArenaAugmentRules;
}
```

Na sala, a regra que o jogo lê é **resolvida** por `getArenaRules(mode, option)`:

- `off`: devolve as regras sem o campo `augments` e com o `loadout` original.
- `normal` ou `chaos`: junta `rules.augments` (com o bloco `chaos` por cima, no caos), calcula o
  catálogo do modo (`augmentPool`, seção 3.1), embrulha o `loadout` para chamar `applyAugments` depois
  dele (serve ao kit, ao equipamento fixo do Gungame e ao que vier) e põe `intermission` em
  `chooseSeconds` se o modo tem o gatilho `intermission` (15 s, como hoje).

### 1.3 Etiquetas no catálogo (para o catálogo se adaptar sozinho)

`AugmentDef` ganha etiquetas que o filtro compara com as **capacidades** do modo, calculadas das
`ArenaRules` (nada digitado à mão por modo):

| Capacidade do modo | Como se calcula | Exemplo de uso |
|---|---|---|
| `respawn` | `rules.respawn.type !== "none"` | Phoenix `needs: "noRespawn"`, Quick Respawn `needs: "respawn"` |
| `levels` | `rules.levels !== undefined` | Qualquer augment que dê arma ou munição: `forbids: ["levels"]` |
| `noLoot` | `rules.noLoot === true` | Augment que solta ou pega item do chão: `forbids: ["noLoot"]` |
| `pve` | modo da história (`isStoryMode`), no futuro o M4 | Augment que só vale contra jogador: `forbids: ["pve"]` |
| `team` | `rules.teamSize > 1` | Reanimar mais rápido: `needs: ["team"]` |
| `gas` | `rules.gas` | (reserva) |

- **Duas classes de exclusão.** *Dura* (etiqueta): o augment **quebra** o modo, sai sempre, até no
  caos. *Mole* (`exclude` do modo): o augment funciona mas **desequilibra** ali, sai no normal e volta
  no caos.
- Etiqueta `humanOnly`: o augment pede uma tecla do jogador (o Dash). Bot não recebe.
- Um teste percorre todos os modos e confere: nenhum augment do pool tem `forbids` que o modo tem, e
  todo `needs` do augment existe no modo.

### 1.4 Gatilhos: o que cada um precisa do motor

| Gatilho | Quem dispara | Peça nova |
|---|---|---|
| `start` | Anfitrião, ao clicar em Start | Nenhuma no worker: as escolhas vão no `startRound` como hoje. A sessão abre uma **janela de escolha** com a fase `intermission` na rodada 0 e depois chama `startRound` |
| `intermission` | Fim de rodada (já existe) | Nenhuma |
| `kills`, `deaths` | O worker avisa cada abate e cada morte | Mensagem `augmentEvent` (worker para a sessão, local, não vai à rede) e contadores no `AugmentDraft`. A escolha chega ao jogo por `setAugments` |
| `checkpoint` | O jogo da história avisa que o grupo cumpriu um passo | Mesmo `augmentEvent`. Hoje o `StoryGame` já tem os passos `reach`, `collect` e `extract` (`StoryStatus.step`) |

Peças novas, todas pequenas e no cliente (`server/` não muda):

1. **`setAugments`** (sessão para worker, no molde do `setKit`): `{ t: "setAugments", round, id, augments }`.
   O jogo compara com o que o jogador tinha e chama `grantAugment` só para o que é novo.
2. **`grantAugment(player, id)`** em `augmentEffects.ts`: soma 1 nível ao estado sem reaplicar o resto
   (não zera `windLeft`, queima nem tempo da última explosão). Para os augments de "começo da
   rodada" (itens, granada) entrega **na hora**.
3. **`augmentEvent`** (worker para a sessão): `{ t: "augmentEvent", round, on: "kill" | "death" | "checkpoint", player?: id }`.
   A contagem e o limiar ficam no `AugmentDraft` da sessão, que é quem sorteia.
4. **Fila de escolhas pendentes** no `AugmentDraft` (hoje há uma oferta por jogador): até 2 pendentes
   por jogador; uma terceira empurra a mais antiga para o sorteio ao acaso.
5. **Zumbis no gancho** (só história): `hookPlayer` e uma entrada no estado para cada `ZombiePlayer`
   que nasce. Sem isso os efeitos de dano não funcionam contra zumbi (seção 0).

### 1.5 Tela do jogador

- Escolha **entre rodadas ou antes da primeira**: os cartões de hoje, na tela inteira, com o relógio.
- Escolha **no meio da partida** (abates, mortes, checkpoint): uma faixa pequena em baixo, **sem
  pausar** (o jogo é P2P, não dá para pausar), com os 3 cartões clicáveis, o relógio (se houver) e um
  aviso de "augment pronto" enquanto não escolhe. As teclas 1 a 3 são das armas, então a tecla de
  escolha rápida fica para decidir no PR 3. Quem está morto esperando renascer vê o mesmo painel.
- A lista "Augments: A x2 · B" que existe hoje continua, só para o dono.

### 1.6 Como migrar `aug1v1` e `aug2v2` sem quebrar

| Passo | O que muda | Quebra algo? |
|---|---|---|
| PR 1 | Nasce a opção da sala. `aug1v1` e `aug2v2` continuam em `ArenaMode`, mas viram **apelidos**: `normalizeMode("aug1v1")` devolve `{ mode: "1v1", augments: "normal" }` e o lobby deixa de listá-los (`ArenaModes` sem eles) | Não: as regras resolvidas de "1v1 + Normal" são as de `aug1v1` de hoje (intervalo de 15 s, `giveAugmentKit`, mapa `arena`) |
| PR 1 | Os testes que usam `aug1v1` e `aug2v2` (`tests/src/augments.test.ts`, `arena.test.ts` linha 1484) passam a pedir `getArenaRules("1v1", "normal")` | Não |
| Mapa | Hoje o Augments só roda no mapa `arena`; com a opção solta, o 1v1 e o 2v2 aceitam o Pátio Quadrado também | É ganho, não quebra. Confirmar no teste por mapa |
| Último PR | Remove os ids `aug1v1` e `aug2v2` de `ArenaMode`, rótulos e tabelas, e o teste do apelido | Só se alguém ainda usar o id antigo. Salas são efêmeras e o id não é salvo em lugar nenhum |
| Documentação | `ARENA.md` (seção Augments e lista de modos), `0008-augments.md` ganha uma nota "substituída em parte por 00NN" | Não |

## 2. Tabela por modo

Valores iniciais (afinar no playtest). "Escolhas" é quantas vezes o jogador escolhe 1 de 3 em cada
gatilho. "Tempo" é a janela para escolher.

| Modo | Vidas | Gatilhos (Normal) | Escolhas máx. | Tempo | Fica de fora (Normal) e por quê | O que muda no Caos |
|---|---|---|---|---|---|---|
| **1v1, 2v2, 3v3** | 1 por rodada, até 5 rodadas | Intervalo: 1 escolha por intervalo (como o aug1v1 e o aug2v2 de hoje). Sem escolha antes da 1ª rodada | 4 (1 por intervalo de uma melhor de 5) | 15 s | Nada fica de fora. Todos os 18 funcionam: uma vida por rodada, os efeitos de "começo da rodada" valem a cada rodada | Começo: 1 escolha (janela de 15 s). Intervalo: 2. Máx. 9. Catálogo de caos entra |
| **1v1v1** | 1 por rodada | Igual ao 1v1 | 4 | 15 s | Nada. Atenção: Vampirism e Bloodlust em 3 jogadores ajudam quem fica fora da briga; afinar no playtest | Igual ao 1v1 |
| **Deathmatch** | Renasce a cada 3 s | Começo: 1. A cada **5 abates do jogador**: 1 (só 5 e 10, o jogo acaba em 15). Sem escolha por morte | 3 | 15 s no começo; 20 s nas outras | **Mole:** teto 2 em Grenadier, Supply Cache e Adrenaline Rush (o `loadout` roda a cada renascimento, então esses 3 voltam a cada vida e acumulam mais que nas rodadas). **Duro:** Phoenix e outros "uma vida só" | Começo: 2. A cada **3 abates** (3, 6, 9, 12: máx. 4). A cada **4 mortes**: 1 (máx. 2, ajuda quem perde). Máx. 8 |
| **Team Deathmatch** | Renasce a cada 3 s | Começo: 1. A cada **4 abates do time**: 1 para **cada jogador do time** (4, 8, 12). Conta o time porque 15 abates divididos por 2 ou 3 jogadores raramente chegam a 5 por pessoa | 4 | 15 s e 20 s | Como no Deathmatch | Começo: 2. A cada 3 abates do time (3, 6, 9, 12: máx. 4). A cada 4 mortes do jogador (máx. 2). Máx. 8 |
| **Gungame** | Renasce a cada 3 s | Começo: 1. A cada **4 abates** do jogador: 1 (4 e 8; o 12º abate vence). Não conta o nível, conta o abate (o rebaixamento por faca não tira escolha) | 3 | 15 s e 20 s | **Duro:** nenhum augment que dê ou troque arma ou munição (hoje não há; vale para os novos). **Mole:** SMG, Rifle e Shotgun Training (a arma muda a cada abate, o bônus vira ruído; entra no lugar o **Gun Training** da seção 3.2); Death Blast (um abate que mata o vizinho dá 2 níveis); teto 2 em Grenadier, Supply Cache e Adrenaline Rush | Começo: 2. A cada 3 abates (3, 6, 9: máx. 3). Death Blast e os de arma por família voltam. Máx. 5 |
| **História (co-op)** | 1 só (sem renascimento hoje) | Começo: 1. **Checkpoint**: 1 por checkpoint. Hoje os checkpoints são os passos da missão (chegar ao mercado e quebrar as 4 caixas): 2 escolhas. Com o M5, cada sala segura | 3 hoje (varia com o mapa do M5) | Aberta (sem relógio): o jogo não pausa e há zumbis. A escolha fica no painel até o jogador clicar | **Mole:** Bloodlust (cada zumbi curaria 25: ele os farmaria sozinho), Blast Ward (zumbi não explode até o especial Explosivo do M5), Adrenaline Rush (a adrenalina some em segundos se dada no meio da missão); tetos 2 em Fleet Foot e Regeneration (o corredor anda a 95% da velocidade do jogador) | Começo: 2. Checkpoint: 2. Bloodlust volta (Blast Ward e Adrenaline Rush continuam fora: não têm o que fazer ali). Máx. 6 |
| **Training** | n/a | Sem augments (só desenvolvimento) | 0 | n/a | n/a | n/a |

Notas por modo:

- **Modo de uma vida só** (a pergunta do usuário): é qualquer modo com `respawn: none` e
  `roundsToWin: 1`. Hoje é a História. Nele o gatilho `start` carrega a maior parte e o resto vem
  de eventos do mapa. Um modo "última pessoa viva" futuro usaria só `start`, e o desenho já o cobre.
- **Modo clássico por rodadas** já é "uma vida por rodada": o intervalo é o gatilho natural e fica
  como hoje. Em partida sem rodadas (`roundsToWin: 1`) com `intermission` não há intervalo, e o
  `start` assume.
- **Overtime** do Deathmatch, Team Deathmatch e Gungame: não há escolhas novas. As pendentes caem no
  sorteio ao acaso quando o overtime começa, e todos voltam com os augments que têm.
- **Team Deathmatch e augments dos colegas:** no PvP em time, colegas **não** veem os augments uns
  dos outros (como hoje no 2v2). Na história sim (`teamSees`), porque não há adversário humano a
  esconder e ajuda a combinar (decisão D8).
- **História, individual ou compartilhado?** Proposta: **individual**. Cada jogador sorteia as suas 3
  e escolhe a sua; o gatilho é do grupo (um passo cumprido vale para todos). Quem morreu e volta no
  checkpoint (M5, opção C) recebe a escolha que ficou pendente. A alternativa "uma escolha só para o
  grupo, todos recebem o mesmo augment" é mais simples de mostrar e mais fácil de equilibrar, mas
  tira a escolha de cada um (decisão D6).
- **Bots:** os bots do lobby (F3) recebem augments em todos os modos que os aceitam, por sorteio
  (seção 4.2). Na história não há bots (`noBots`).

## 3. Catálogo

### 3.1 Compatibilidade dos 18 augments atuais

Legenda: **✓** vale como está. **⚠** vale com teto ou ajuste (mole: sai ou cai no caos, ver tabela
2). **✗** fica de fora. Colunas: **R** modos por rodadas (1v1, 2v2, 3v3, 1v1v1), **D** Deathmatch e
Team Deathmatch, **G** Gungame, **H** História.

| Augment | R | D | G | H | Observação |
|---|---|---|---|---|---|
| Thick Skin | ✓ | ✓ | ✓ | ✓ | Dano de zumbi também passa pelo gancho do jogador, sem peça nova |
| Blast Ward | ✓ | ✓ | ✓ | ✗ | Na história só volta com um inimigo que explode (especial Explosivo, M5 PR 8) |
| Fleet Foot | ✓ | ✓ | ✓ | ⚠ | História: teto 2, o corredor anda a 95% da velocidade do jogador |
| Adrenaline Rush | ✓ | ⚠ | ⚠ | ✗ | D e G: teto 2 (volta a cada renascimento). H: a adrenalina some em segundos se dada no meio da missão |
| Quick Hands | ✓ | ✓ | ✓ | ✓ | |
| Field Medic | ✓ | ✓ | ✓ | ✓ | |
| SMG Training | ✓ | ✓ | ✗ | ✓ | G: a arma muda a cada abate. H precisa dos zumbis no gancho |
| Rifle Training | ✓ | ✓ | ✗ | ✓ | idem |
| Shotgun Training | ✓ | ✓ | ✗ | ✓ | idem |
| Supply Cache | ✓ | ⚠ | ⚠ | ✓ | D e G: teto 2 (volta a cada renascimento). Só soma itens, não solta nem pega do chão, então o `noLoot` do Gungame não é violado. Limitado pela mochila |
| Grenadier | ✓ | ⚠ | ⚠ | ✓ | D e G: teto 2. No Gungame a granada abate normalmente; não pula nível porque o nível sobe por abate, e não por arma |
| Regeneration | ✓ | ✓ | ✓ | ⚠ | História: teto 2, tira a tensão do trecho entre hordas |
| Vampirism | ✓ | ✓ | ✓ | ✓ | H precisa dos zumbis no gancho |
| Frostbite | ✓ | ✓ | ✓ | ✓ | H: a lentidão do jogo (`freeze`) vale em `ZombiePlayer`; conferir na implementação que a IA própria do zumbi respeita `speed` |
| Incendiary Rounds | ✓ | ✓ | ✓ | ✓ | H: o fogo guarda o estado no runtime dos augments, então o zumbi precisa de uma entrada nele (mesma peça dos zumbis no gancho) |
| Bloodlust | ✓ | ✓ | ✓ | ⚠ | H: farmável (25 de vida por zumbi). Sai no normal, volta no caos |
| Death Blast | ✓ | ✓ | ⚠ | ✓ | G: um abate que mata o vizinho dá 2 níveis. Sai no normal, volta no caos. O Death Blast não machuca colega (`Player.damage`) |
| Second Wind | ✓ | ✓ | ✓ | ✓ | "Uma vez por rodada" vira "uma vez por vida" (o `loadout` roda a cada renascimento). Na história, uma vez por missão; proposta: recarregar a cada checkpoint |

### 3.2 Augments novos de modo (opcionais, baratos)

| Augment | Modo | Efeito | Custo |
|---|---|---|---|
| Gun Training | Gungame (`needs: levels`) | Mais 6% de dano com **qualquer arma de fogo**, por nível, até 3. Entra no lugar das 3 famílias | Barato: o gancho de dano já olha a arma; é uma 4ª entrada no `weaponGroup` |
| Helping Hand | História e times (`needs: team`) | Reanima 40% mais rápido, até 2 | Barato: `doAction` com a ação `Revive`, no molde do Field Medic |
| Quick Respawn | Modos com renascimento (`needs: respawn`) | Renasce 0,5 s mais cedo, até 2 (de 3 s para 2 s) | Pequeno: `_respawnAt` em `ArenaGame` ganha um desconto por jogador |

### 3.3 Catálogo de caos (10)

Só entram no perfil **Chaos**. Todos respeitam as etiquetas (seção 1.3). "Visível" é o que o
adversário vê como consequência (o nome do augment continua escondido).

| # | Augment | Efeito (por nível, valores iniciais) | Base no motor | Custo | Modos | Visível |
|---|---|---|---|---|---|---|
| C1 | Glass Cannon | +30% de dano causado e +20% de dano recebido, até 2 | Gancho de `damage` (os dois lados) | **Barato** | todos | Não |
| C2 | Executioner | +25% de dano em quem está com menos de 40% de vida, até 2 (ideia "Caçador" do `augments-effects.md`) | Gancho de `damage` lendo a vida do alvo | **Barato** | todos | Não |
| C3 | Berserker | Quanto menos vida, mais dano: até +40% perto de 0 (ideia "Mais dano com pouca vida") | Gancho de `damage` lendo a vida de quem atira | **Barato** | todos | Não |
| C4 | Thorns | Devolve 15% do dano de tiro e corpo a corpo recebido a quem causou, até 2. Não devolve explosão nem gás (evita laço) | Gancho de `damage`, com uma trava para não responder a si mesmo | **Barato** | todos | Não (o atacante só vê a própria vida cair) |
| C5 | Reload Shield | 0,5 s de proteção ao começar a recarregar, no máximo 1 vez a cada 8 s (ideia "Escudo ao recarregar", que o `augments-effects.md` marcou como forte demais sem espera) | `Player.protect` no gancho de `doAction` | **Barato** | todos | **Sim**: o escudo azul de `protect` aparece para todos |
| C6 | Bandoleer | Ganha 1 granada de fragmentação a cada abate (até o que a mochila leva) (ideia "Granada extra por abate") | `InventoryManager` no gancho de abate | **Barato** | todos (soma item, não pega do chão, então vale no Gungame) | Não |
| C7 | Adrenal Surge | Ao cair abaixo de 50% de vida: pressa por 3 s, no máximo 1 vez a cada 12 s | `giveHaste` no gancho de dano recebido | **Barato** | todos | Sim: a pressa do jogo |
| C8 | Wildfire | Um abate com o inimigo em chamas incendeia os inimigos a até 12 de distância, com o fogo de 1 nível do Incendiary Rounds | Fogo do runtime + varredura dos jogadores perto | **Barato a médio**: uma varredura por abate | todos (na história precisa dos zumbis no gancho) | Sim: só se vê a vida descer, como o fogo |
| C9 | Phoenix | Uma vez por partida, uma morte vira volta com 50% de vida e 2 s de proteção (ideia "Ressurreição única", Hades) | Gancho de morte. O jogo base trata a morte antes do gancho, então precisa tratar `willRespawn` | **Médio** (peça nova) | `needs: noRespawn`: modos por rodadas e História. **Sai** onde há renascimento | Sim: o jogador volta |
| C10 | Dash | Um impulso curto na direção do movimento, recarga de 8 s (ideia "Dash curto") | Tecla nova, mensagem de entrada no protocolo e mover a posição com colisão | **Caro** (peça nova no cliente e no protocolo), `humanOnly` | todos | Sim: o movimento |

Ideias que **não** entram (e por quê): *tamanho maior* (Potato, `incrementFat`) e *perks* do jogo base
mudam `scale`/lista de perks que **todos** recebem, então entregariam o augment ao adversário;
*Ricochete* e *Perfuração* pedem mudança na colisão da bala (médio, fica para depois);
*Vida máxima maior* continua sem solução (a vida é limitada a 100 no `Player` e no cliente).

**O que o perfil Chaos muda além do catálogo** (por modo, na tabela 2): mais escolhas por gatilho,
gatilhos mais frequentes, `maxPicks` maior, teto de nível +1 nos augments de atributo, e as
exclusões **moles** caem. As **duras** (etiquetas) não caem: o caos é estranho, não quebra o modo.
Cada oferta do caos garante **pelo menos 1 cartão do catálogo de caos**, se houver um disponível
(decisão D9).

## 4. Equilíbrio e segredo

### 4.1 Segredo em todos os modos

A regra de hoje vale para qualquer modo e gatilho: **o estado dos augments existe só no
anfitrião**, e cada jogador recebe só o seu.

| O que | Quem sabe |
|---|---|
| Se a sala tem augments e o perfil (Off, Normal, Chaos) | Todos (`ArenaLobbyState.augments`). Não entrega nada: o catálogo é público no código |
| Opções, escolhas e lista de cada jogador | O dono (mensagem `augments` só para ele, a mesma de hoje, usada também nos gatilhos do meio da partida) e o anfitrião |
| Eventos do worker (`augmentEvent`) | Só a sessão do anfitrião, local. Não vão à rede |
| `setAugments` (sessão para worker) | Só no anfitrião |
| Colegas de time | Não veem no PvP. Veem na história, se a decisão D8 for aprovada |
| Espectadores | Não veem. Seguem um jogador como hoje, sem a lista dele |
| O que o adversário vê | Só as **consequências** que o jogo já mostra (lentidão, pressa, explosão, o escudo, a volta do Phoenix). Nunca o nome do augment |

- Nenhum augment novo usa perk, papel, tamanho ou item novo: o estado normal do jogador não muda.
  É a regra que impede a revelação (seção 3 do `augments-effects.md`).
- A pergunta "dá para deduzir pela rede que o jogador escolheu algo?" tem resposta **não**: as
  mensagens de escolha vão no canal `ctl` de cada convidado, que ninguém mais recebe, e o canal do
  jogo (`game-N`) não ganha mensagem nova.
- **Limite herdado, não novo:** o anfitrião vê tudo (o jogo roda no navegador dele). Quem hospeda
  consegue ler as escolhas dos outros. É a limitação do P2P que já existe nos augments de hoje.

### 4.2 Bots

- Os bots recebem augments em todos os modos que os aceitam, **sorteados pelo anfitrião**: assim que
  um gatilho vale para um bot, a sessão sorteia as opções e escolhe **uma ao acaso na hora**, sem
  relógio. Nada vai à rede.
- A IA do bot (F3) não sabe usar nada além de andar, mirar e atirar: os efeitos passivos funcionam
  (dano, vida, lentidão), augments com tecla (Dash) **não** entram no sorteio dos bots (`humanOnly`).
- Nível do bot (Easy, Normal, Hard) **não** muda quantas escolhas ele tem. Opção futura: o Hard
  escolhe de uma lista de preferência em vez de ao acaso (decisão D10).

### 4.3 Tetos de acúmulo

Três camadas, da mais larga para a mais estreita:

| Camada | Onde | Valor inicial |
|---|---|---|
| Níveis por augment | `max` do catálogo (1 a 3), igual a hoje | Não muda |
| Teto do modo | `caps` em `ArenaAugmentRules` | 2 para os augments que voltam a cada vida (Grenadier, Supply Cache, Adrenaline Rush) em Deathmatch, Team Deathmatch e Gungame; 2 para Fleet Foot e Regeneration na história |
| Escolhas por partida | `maxPicks` | Rodadas 4 (Chaos 9), Deathmatch 3 (8), Team Deathmatch 4 (8), Gungame 3 (5), História 3 (6) |

Outras regras de equilíbrio:

- **A cada vida, não a cada rodada:** nos modos com renascimento o `loadout` roda a cada renascimento,
  então os augments de "começo da rodada" voltam a cada vida (tetos acima) e o Second Wind recarrega
  por vida.
- **Quem lidera não acumula sem fim:** o gatilho por abates tem um limite (`max` do gatilho) e o jogo
  acaba logo depois (15 abates no Deathmatch, 12 níveis no Gungame). O gatilho por mortes, que ajuda
  quem perde, só existe no Chaos.
- **Medir:** o gancho de dano é uma chamada extra por dano (custo nulo medido no M3). Na história,
  60 zumbis no gancho e no runtime precisam de uma medida de tick com hordas cheias antes de liberar
  (como o `m5-campaigns.md` pede para os bots); o meio é `arenaNetStats()` e o HUD do anfitrião.
- **Afinar os valores** pelo placar de quem escolheu o quê em partidas de teste. Registrar a medida
  em `ARENA.md` quando houver.

## 5. Fatias de entrega

Cada linha é um PR pequeno. Mudança de interface ou rede pede teste de ponta a ponta com duas
páginas (`AGENTS.md`). Cada PR atualiza `ARENA.md`, o `ROADMAP.md` e, quando decide algo, uma nota em
`docs/decisions/`.

| PR | Entrega | O que dá para jogar | Depende de |
|---|---|---|---|
| 1 | `ArenaAugmentRules` e `getArenaRules(mode, option)`; seletor Off/Normal no lobby; `augments` em `ArenaLobbyState`; `aug1v1` e `aug2v2` viram apelidos escondidos; 1v1, 2v2, 3v3 e 1v1v1 aceitam a opção (gatilho `intermission`, igual a hoje) | **1v1, 2v2, 3v3 e 1v1v1 com augments ligados ou desligados.** O 3v3 e o 1v1v1 ganham augments. Testes dos modos antigos passam com o apelido | M3 (feito) |
| 2 | Etiquetas `needs`/`forbids` e `humanOnly` no catálogo, `augmentPool` por modo, `caps` e `exclude`, teste que percorre todos os modos; gatilho `start` (janela antes da 1ª rodada); `loadout` que junta o equipamento do Gungame com os augments | **Gungame e Deathmatch com augments só no começo.** História também, só no começo | PR 1 |
| 3 | Mensagens `setAugments` e `augmentEvent`, `grantAugment`, fila de pendentes, faixa de escolha no meio da partida; gatilhos `kills` (jogador e time) e `deaths`; Gun Training e Quick Respawn; teste de ponta a ponta com 2 páginas | **Deathmatch, Team Deathmatch e Gungame completos** (escolhas a cada N abates) | PR 2 |
| 4 | Zumbis no gancho e no runtime de augments; gatilho `checkpoint` ligado aos passos da missão; `teamSees`; Helping Hand; medida de tick com 60 zumbis | **História com augments**: 1 no começo e 1 por passo da missão. Efeitos de dano passam a valer contra zumbi | PR 2, PR 3 e o PR #15 (feito) |
| 5 | Perfil **Chaos** no seletor, bloco `chaos` de cada modo e os augments C1 a C7 (todos baratos) | **Perfil Chaos** nos modos dos PRs 1 a 4 | PR 3 (os gatilhos do caos usam os do meio da partida) |
| 6 | C8 (Wildfire) e C9 (Phoenix, com o tratamento de `willRespawn`) | Mais dois augments de caos | PR 5 |
| 7 | Remover `aug1v1` e `aug2v2` de `ArenaMode`; C10 (Dash) só se aprovado; nota `docs/decisions/` final e afinação dos números | Limpeza e o augment que pede peça nova | PR 6 |

Se o usuário quiser a opção rápida, os **PRs 1 e 2 já entregam a opção em todos os modos**, com os
gatilhos de começo e de intervalo. Os PRs 3 e 4 trazem os gatilhos próprios de cada formato.

## 6. Riscos

| Risco | Por quê | Mitigação |
|---|---|---|
| Escolha no meio da luta distrai ou dá vantagem a quem está calmo | O jogo não pausa | Faixa pequena, sem tela cheia, escolha aberta 20 s e depois sorteio. Na história, sem relógio |
| Um augment quebra um modo por engano | Mais modos, mais combinações | Etiquetas e teste que percorre todos os modos (seção 1.3); novo augment sem etiqueta não passa |
| Zumbis no gancho pesam no tick | Até 60 zumbis vivos | Medir antes de liberar (PR 4); o custo por zumbi é a chamada extra de `damage` e uma entrada no `Map` |
| Mudança em `getArenaRules` (cerca de 35 usos) | API muito usada | Segundo argumento opcional; quem não passa continua com as regras de hoje |
| Aliases `aug1v1`/`aug2v2` esquecidos | Dois caminhos para o mesmo modo | O PR 7 os remove; até lá um teste confere que o apelido resolve às mesmas regras |
| Phoenix e Dash mexem em peças do jogo base | `Player` e protocolo são compartilhados | Ficam nos PRs 6 e 7, depois da aprovação; Dash só se o usuário quiser |
| Host adulterar as escolhas | O anfitrião roda a partida no navegador | Limite do P2P, igual ao dos augments de hoje; não é novo |

## 7. Decisões para o usuário

Nada aqui foi decidido. A coluna "Recomendação" é só a minha sugestão.

| # | Decisão | Opções | Recomendação |
|---|---|---|---|
| D1 | Valores da opção da sala | (a) Off / On; (b) Off / Normal / Chaos; (c) Off / Normal agora e o Chaos só depois de provar o resto | **(c)**. O seletor nasce com Off e Normal (PR 1) e o Chaos entra no PR 5, sem mexer no resto |
| D2 | O que acontece com `aug1v1` e `aug2v2` | (a) somem já, no PR 1; (b) viram apelidos escondidos por alguns PRs e saem no PR 7; (c) ficam como atalhos no lobby | **(b)**. Zero risco para os testes e para quem ainda tem a aba antiga aberta; sem dois modos iguais para sempre |
| D3 | Escolha antes da 1ª rodada nos modos por rodadas (1v1, 2v2, 3v3, 1v1v1) | (a) nenhuma (como hoje); (b) 1 escolha de começo; (c) nenhuma no Normal e 1 no Chaos | **(c)**. Mantém o Normal igual ao Augments de hoje e dá mais caos no Chaos |
| D4 | Deathmatch e Team Deathmatch: quando escolher | (a) só no começo; (b) começo mais a cada N abates; (c) começo, abates e mortes | **(b)** no Normal (jogador no Deathmatch, time no Team Deathmatch) e **(c)** no Chaos. Quem perde ganha mais augments só quando o usuário quiser o caos |
| D5 | Gungame | (a) só no começo; (b) começo mais a cada 4 abates; (c) sem augments | **(b)**, com SMG/Rifle/Shotgun Training e Death Blast fora (voltam no Chaos) e o Gun Training no lugar. Se quiser o Gungame puro, **(a)** |
| D6 | História: escolha individual ou do grupo | (a) individual: cada um sorteia e escolhe; (b) do grupo: uma escolha para todos, o mesmo augment para os quatro; (c) individual com o grupo vendo as escolhas | **(a)**. Cada jogador monta a sua build, e o gatilho continua sendo do grupo |
| D7 | História: o que é "checkpoint" até o M5 ter checkpoints de verdade | (a) os passos da missão (mercado e caixas, 2 escolhas); (b) só o começo; (c) esperar o M5 | **(a)**. Usa o que já existe (`StoryStatus.step`) e o gatilho `checkpoint` se liga depois à sala segura sem mudar o resto |
| D8 | Quem vê os augments de quem | (a) ninguém vê o dos outros, em nenhum modo; (b) colegas veem no co-op (história) e não no PvP; (c) colegas veem em qualquer modo de time | **(b)**. Não há adversário humano a esconder na história e ajuda a combinar; no PvP segue como hoje |
| D9 | O que o Chaos muda | (a) só o catálogo extra; (b) catálogo, mais escolhas, tetos maiores e as exclusões moles caem; (c) como (b) e cada oferta garante 1 cartão de caos | **(c)**. É o que faz o Chaos parecer outro jogo; (a) é seguro mas pouco diferente do Normal |
| D10 | Bots | (a) sorteio ao acaso em todos os níveis; (b) o Hard escolhe de uma lista de preferência; (c) bots sem augments | **(a)**. É o que já acontece e não pede IA nova; (b) fica como melhoria |
| D11 | Janela de escolha no meio da partida | (a) faixa pequena sem pausa, 20 s e depois sorteio; (b) escolha só quando o jogador morre; (c) tela cheia com pausa curta do jogo | **(a)**. Pausar não dá em P2P com vários jogadores (c); (b) atrasa a escolha demais no Deathmatch |
| D12 | Augments de caos | (a) os 10 da lista; (b) só os 7 baratos (C1 a C7) primeiro, Wildfire e Phoenix depois, Dash só se pedir; (c) outra lista | **(b)**. Entrega o Chaos cedo, sem peça nova no jogo base; Phoenix e Dash mexem em peças compartilhadas |
| D13 | Valores iniciais (quantidades por gatilho, tetos, números dos augments) | (a) aceitar e afinar no playtest; (b) o usuário revisa a tabela 2 antes do PR 1 | **(a)**. Todos estão fáceis de trocar (`ArenaAugmentRules`, `AugmentValues`) |
| D14 | Augments específicos de modo (Gun Training, Helping Hand, Quick Respawn) | (a) entram junto dos PRs 3 e 4; (b) ficam de fora; (c) só o Gun Training | **(a)**. São baratos e evitam que o catálogo do Gungame, da história e dos modos com renascimento fiquem fracos |

### O que não depende do usuário

Ficam registradas aqui para quem implementar:

1. Zumbis no gancho de dano e no runtime dos augments (seção 0): sem isso, a história com augments
   é só atributo.
2. `grantAugment` não pode reaplicar o estado todo (zera Second Wind e fogo).
3. O `loadout` do Gungame precisa chamar `applyAugments`.
4. Um teste que percorre todos os modos e confere as etiquetas.
5. Conferir, na implementação, se o fogo, a lentidão e o Death Blast funcionam em `ZombiePlayer`
   (a IA do zumbi tem a velocidade própria, `speedMult`).
