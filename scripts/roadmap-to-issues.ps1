# Cria os labels e uma issue para cada item ABERTO do ROADMAP.md.
#
# Pode rodar de novo: o script lê as issues que já existem (`gh issue list --state all`), pula as que têm
# o mesmo título e reaproveita o número delas nas dependências. Precisa do `gh` logado, com permissão de
# triagem no repositório. Rode com `pwsh` (PowerShell 7), por causa dos acentos nos argumentos do `gh`.
#
#   pwsh scripts/roadmap-to-issues.ps1            # só mostra o que criaria
#   pwsh scripts/roadmap-to-issues.ps1 -Create    # cria de verdade
#
# Em `body`, `{{F3}}`, `{{F4}}` e os outros viram `#N` da issue de mesmo `key` (as dependências ficam
# antes na lista). O item feito não ganha issue: ele fica no ROADMAP.md, em "Feito". Item novo do
# roadmap: acrescente aqui, ou abra a issue pelo template "Item do roadmap".
#
# Quadro (projeto `surviv_Arena Roadmap`): o script não mexe nele. Depois de criar, adicione a issue com
# `gh project item-add` e preencha Status, Tipo e Branch (veja AGENTS.md).

param([switch]$Create)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$repo = "gabrielyonaminework/surviv_Arena"

$labels = @(
    @{ name = "roadmap"; color = "1d76db"; description = "Item do ROADMAP.md" },
    @{ name = "mode"; color = "0e8a16"; description = "Modo de jogo novo" },
    @{ name = "foundation"; color = "5319e7"; description = "Peça que mais de um modo usa" },
    @{ name = "tech-debt"; color = "fbca04"; description = "Backlog técnico" },
    @{ name = "bug"; color = "d73a4a"; description = "Something isn't working" },
    @{ name = "distribution"; color = "006b75"; description = "App, rede e como as pessoas entram" },
    @{ name = "later"; color = "c5def5"; description = "Fica para depois, fora da fila de agora" }
)

function Body($goal, $deps, $done, $open, $decided, $links) {
    @"
### Objetivo

$goal

### Dependências

$deps

### Critério de pronto

$done

### Decisões em aberto

$open

### Decisões tomadas

$decided

### Links

$links
"@
}

$issues = @(
    @{
        key    = "F3"
        title  = "F3. Bots: o que ficou pendente"
        labels = "roadmap,foundation"
        body   = Body `
            "O F3 (bots de jogo, ``BotManager``, **+ bot** no lobby) está feito. Esta issue junta o que ele deixou para o M4 e o M5: vida máxima e multiplicadores de dano e de velocidade **por bot** (pedem campos no ``Player`` compartilhado), bots em um time à parte (além de ``teamCount``) sem lotar o grupo, bots no subterrâneo (navegação por camada), granadas, reanimar companheiros e a medida de kB/s por convidado com bots à vista. Também fecha os números provisórios (máximo de bots e níveis)." `
            "F3 (feito, #11). O M4 (#{{M4}}) e o M5 (#{{M5}}) pedem os campos por bot; os zumbis do modo história só passam a usar o ``BotManager`` depois deles." `
            "- ``Player`` com vida máxima e multiplicadores de dano e de velocidade por bot, sem mudar o jogo para quem não usa; um teste confere.`n- ``BotManager.add`` aceita um time além de ``teamCount`` sem lotar o grupo do modo.`n- Tick e kB/s por convidado medidos com bots à vista e anotados em ``ARENA.md``.`n- Os valores provisórios confirmados (ou trocados) pelas pessoas e a nota ``docs/decisions/0009-bots.md`` atualizada." `
            "- Quantos bots ao mesmo tempo (hoje 8 por sala, ``ARENA_MAX_BOTS``) e quais níveis (hoje Easy, Normal e Hard, padrão Normal). Provisórios, fáceis de trocar em ``client/src/arena/arenaBots.ts``.`n- Bots no subterrâneo: só vale se o Silo Zero virar o mapa mais jogado com bots (``docs/design/f4-maps.md``, D9).`n- Granadas e reanimar companheiros: entram no F3 ou só no M5?" `
            "- O bot é um ``Player`` com um ``BotClient`` que descarta as mensagens e joga mandando o mesmo ``InputMsg`` de um cliente; navegação A\* por grade; percepção só do que um jogador veria; estados patrulhar, perseguir, atacar, fugir e curar.`n- Medido (100 tps, orçamento de 10 ms): 1 bot 0,06 ms por tick, 5 bots 0,37 ms, 20 bots 2,7 ms." `
            "Nota ``docs/decisions/0009-bots.md`` e seção Bots do ``ARENA.md``. PRs: #11 (F3), #15 (modo história, que usa IA própria para os zumbis). Item do ``ROADMAP.md``: F3."
    },
    @{
        key    = "F4"
        title  = "F4. Próximos mapas: Silo Zero, Estação Norte e Duas Vias"
        labels = "roadmap,foundation"
        body   = Body `
            "A primeira leva do F4 (formato ``mapGen.layout``, nascimento por lista, mapa por modo, **Rua Sem Saída** e **Pátio Quadrado**) está feita. Faltam os três mapas seguintes e as opções que ficaram para depois: **Silo Zero** (inspirado em Nuke, Counter-Strike; o primeiro com subterrâneo e segredos), **Estação Norte** (inspirado em Metro, Battlefield; túnel) e **Duas Vias** (inspirado em Dust II, Counter-Strike; assimétrico, três rotas)." `
            "F4, primeira leva (feita, #13 e #14). Os mapas novos entram um por PR; a Estação Norte depende do Silo Zero (túnel e camadas). Os bots do #{{F3}} só descem ao subterrâneo se houver navegação por camada." `
            "- Cada mapa é um ``MapDef`` com ``layout``, uma entrada em ``ArenaMaps``, os modos que o aceitam em ``ArenaRules.maps`` e a planta em SVG (``docs/maps/``); o teste de ``tests/src/arenaMaps.test.ts`` passa.`n- Tick medido no navegador do anfitrião (abaixo de 5 ms) e anotado em ``ARENA.md``.`n- O lobby só oferece o mapa nos modos em que ele funciona." `
            "- Mapa **aleatório** e votação do mapa (hoje só o anfitrião escolhe).`n- Duas Vias é assimétrico: só em Deathmatch e Team Deathmatch, ou também nos modos por rodadas?`n- Peça nova de segredo montada com o que o jogo já tem (``docs/design/f4-maps.md``, D8 b).`n- Bots no subterrâneo (D9)." `
            "- Primeira leva: Rua Sem Saída e Pátio Quadrado; o anfitrião escolhe o mapa; tamanho até 200 de lado, medindo o tick; enchimento por mapa; segredos só com o que o jogo já tem; Gungame sem item em segredo (``noLoot``); bots só na superfície.`n- Pátio Quadrado também no 1v1 e no 2v2 clássicos.`n- ``Inspirado em`` é a planta e o ritmo: nome, arte e marcas do original não entram." `
            "Desenho: ``docs/design/f4-maps.md`` (seção 6, fatias 4 a 7). Nota ``docs/decisions/0010-hand-made-maps.md``. PRs: #12 (desenho), #13 (formato e Rua Sem Saída), #14 (Pátio Quadrado). Item do ``ROADMAP.md``: F4."
    },
    @{
        key    = "M3b"
        title  = "M3b. Augments em qualquer modo"
        labels = "roadmap,mode"
        assignee = "joaoevalente97"
        body   = Body `
            "Os augments viram uma **opção da sala** que o dono liga ou desliga em qualquer modo, e **cada modo tem as próprias regras de quando e quantos** (só no começo onde há uma vida só, a cada N abates no Deathmatch, nos safepoints da história). O catálogo se adapta ao modo (o Gungame não pode ter augment que dê arma ou munição que pule nível) e um perfil opcional **Chaos** traz augments mais fortes e estranhos. Hoje os augments só existem em ``aug1v1`` e ``aug2v2``." `
            "M3 (feito, #10) e F2 (feito). A fatia 4 usa o modo história (#15, feito) e a 3 usa o renascimento (F1, feito). Os checkpoints de verdade vêm do M5 (#{{M5}})." `
            "- Seletor da opção no lobby (Off e Normal; Chaos depois) e ``ArenaRules.augments`` como objeto com gatilhos, quantidade, opções, tempo e filtro do catálogo.`n- 1v1, 2v2, 3v3 e 1v1v1 aceitam a opção; ``aug1v1`` e ``aug2v2`` continuam funcionando até saírem.`n- Gungame, Deathmatch, Team Deathmatch e história com as regras próprias; teste que percorre todos os modos.`n- Os adversários continuam sem ver os augments (a história pode mostrar aos colegas, D8).`n- Cada PR com teste de ponta a ponta de duas páginas e ``ARENA.md`` e ``ROADMAP.md`` atualizados." `
            "As decisões D1 a D14 de ``docs/design/augments-modes.md`` (seção 7) são das pessoas: valores da opção, destino de ``aug1v1``/``aug2v2``, escolha antes da 1ª rodada, quando escolher no Deathmatch e no Gungame, história individual ou do grupo, o que é checkpoint, quem vê os augments de quem, o que o Chaos muda, bots, janela de escolha, lista do Chaos, valores iniciais e augments de modo. O desenho traz uma recomendação para cada uma." `
            "- Direção do usuário: opção da sala em qualquer modo, regras próprias por modo, catálogo adaptado ao jogo e perfil de caos opcional.`n- Desenho proposto em 7 PRs pequenos (fatias 1 e 2 já entregam a opção em todos os modos). Nenhuma decisão D1 a D14 foi tomada." `
            "Desenho: ``docs/design/augments-modes.md`` (fatias na seção 5). Base: ``docs/design/augments-effects.md`` e ``docs/decisions/0008-augments.md``. PRs: #10 (M3), #19 (desenho). Item do ``ROADMAP.md``: M3b."
    },
    @{
        key    = "D1"
        title  = "D1. App Windows portátil e conexão sem configuração"
        labels = "roadmap,distribution"
        assignee = "joaoevalente97"
        body   = Body `
            "Quem abre o executável já vê o lobby e fica pronto para receber conexões, igual para qualquer pessoa, com o menor custo e a maior segurança. O app descobre e mostra o convite, com botão de copiar. Hoje os amigos entram por ``http://<IP público>:3000`` (UPnP no roteador) e a abertura expira." `
            "Nenhuma para as fatias 1 a 3. As fatias 4 em diante dependem das decisões 1 a 3 do desenho (caminho principal e conta Cloudflare). Se o caminho E for escolhido, ele substitui o TURN avulso (#{{TURN}})." `
            "Um anfitrião abre o app, copia o convite e um convidado de outra rede entra pelo navegador sem ninguém mexer em roteador ou firewall. Cada fatia é um PR para ``dev`` com teste (ponta a ponta quando mexe em rede ou interface)." `
            "As 14 decisões da seção 7 de ``docs/design/networking.md``: caminho principal (A a E), dono da conta Cloudflare, aceitar operar um Worker, forma do app (PWA, Tauri...), se o convidado precisa do ``.exe``, assinatura de código, TURN, privacidade do IP, destino do servidor local, onde hospedar o cliente, domínio, código do convite, plano C manual." `
            "- Achado: o UPnP do roteador responde; o cliente de ``server/src/api/upnp.ts`` não o acha porque o multicast SSDP sai pela interface errada (adaptadores virtuais). Conserto: busca por interface (fatia 1, não depende das decisões; em andamento no PR #20).`n- Recomendação (a decidir): cliente estático em HTTPS + sinalização mínima em Cloudflare Workers e Durable Objects + STUN, TURN só se medir necessidade; app em duas etapas (PWA, depois Tauri se pedirem o ``.exe``). Plano B: Trystero." `
            "Desenho: ``docs/design/networking.md`` (fatias na seção 6.1). Nota ``docs/decisions/0006-home-hosting.md``. PRs: #18 (pesquisa e desenho), #20 (fatia 1, SSDP por interface, aberto), #7 (IP público e UPnP). Item do ``ROADMAP.md``: D1."
    },
    @{
        key    = "M4"
        title  = "M4. Arena PvE"
        labels = "roadmap,mode"
        body   = Body `
            "Os jogadores contra bots, em ondas ou rodadas." `
            "F2 (feito) e F3 (bots, feito, #11). O que o F3 deixou pendente, como vida e força por bot, está em #{{F3}}." `
            "Uma sala em que os jogadores enfrentam bots por ondas ou rodadas, com vitória e derrota definidas, declarada como ``ArenaRules`` no lobby. Tick medido com o número de bots da partida." `
            "- Ondas crescentes ou rodadas fixas.`n- Dificuldade conforme o número de jogadores.`n- Quantos bots ao mesmo tempo e quais níveis (provisórios no F3)." `
            "Nenhuma ainda. É o menor modo com bots: o F3 já está pronto." `
            "Item do ``ROADMAP.md``: M4 (primeiro da ordem sugerida). Bots: ``docs/decisions/0009-bots.md``, PR #11."
    },
    @{
        key    = "M5"
        title  = "M5. Campanhas estilo Left 4 Dead"
        labels = "roadmap,mode"
        body   = Body `
            "Grupo cooperativo atravessa um mapa até um ponto de chegada, contra hordas de bots, com eventos e um final. A primeira missão (zombie supply run) já entrou pelo modo história do Gabriel (#15) e cobre uma parte: modo no lobby, 1 a 4 jogadores, objetivos de chegar e de ficar na zona, zumbis e hordas. Faltam o mapa em faixa com ``mapGen.layout``, checkpoints, diretor de hordas, tanque e especiais, e usar os bots do F3. O M5 **não** está feito." `
            "F1, F2 e F3 (feitos); ``mapGen.layout`` do F4 (feito); vida e força por bot (#{{F3}}). A fatia 5 usa a medição do F3. O M3b (#{{M3b}}) liga os augments aos checkpoints." `
            "Desenho aprovado pelas pessoas; depois, uma campanha jogável do início ao ponto de chegada, em PRs pequenos (fatias 1 a 9 do desenho). Quebre em várias issues quando o desenho for aprovado." `
            "As decisões D1 a D15 de ``docs/design/m5-campaigns.md`` (seção 10): tema dos inimigos, duração do mapa, número de jogadores, como fazer o mapa, mapas na v1, equipamento, volta de quem morre, derrota, dificuldade, fogo amigo, limite de bots vivos, queda de rede, evento final, lugar no lobby e especiais." `
            "- O desenho está **aprovado em parte**. Decidido: o mapa da campanha fica no M5 e o F4 só entrega o formato ``layout``; o modo história cobre o modo no lobby, 1 a 4 jogadores, a vitória ao extrair e a derrota quando todos morrem.`n- A integração do modo história não decide nada do desenho (``docs/decisions/0011-story-mode.md``)." `
            "Desenho: ``docs/design/m5-campaigns.md``. Quadro do que o modo história cobre: ``STORY.md`` (seção Relação com o M5). PRs: #5 (desenho), #15 (modo história), #17 (relação com o M5). Item do ``ROADMAP.md``: M5."
    },
    @{
        key    = "TURN"
        title  = "TURN para redes com NAT restritivo"
        labels = "roadmap,tech-debt,distribution"
        body   = Body `
            "Hoje só o STUN do Google é usado; redes com NAT simétrico falham com ""P2P connection failed"". Adiado." `
            "Nenhuma. A fatia 3 do D1 (#{{D1}}) mostra no lobby o caminho da conexão e o motivo da falha, e serve para medir a necessidade antes de ligar o TURN." `
            "Jogadores atrás de NAT restritivo conectam usando um servidor TURN configurado, e a falha de conexão mostra o motivo." `
            "Onde hospedar o TURN e quem paga (Cloudflare TURN, Open Relay ou coturn próprio); se haverá o modo só relay para esconder o IP." `
            "Adiado até haver necessidade medida. Se o caminho E do D1 for escolhido, esta issue vira a fatia 7 dele (credenciais TURN vindas do Worker)." `
            "Item do ``ROADMAP.md``: Backlog técnico. Desenho: ``docs/design/networking.md`` (seção 3.3 e decisão 7)."
    },
    @{
        key    = "Q2"
        title  = "Q2. Loadouts personalizados"
        labels = "roadmap,later"
        body   = Body `
            "Cada jogador monta e guarda os seus próprios conjuntos (armas, armadura, cura, mira) e escolhe qual usar na sala, no lugar dos 4 kits fixos (``ArenaKits`` em ``client/src/arena/arenaTypes.ts``)." `
            "F2 (feito). Só entra na fila depois que os modos e os mapas estiverem estáveis." `
            "O jogador monta e salva pelo menos 2 conjuntos e escolhe um na sala. O anfitrião valida o conjunto antes da partida (nada fora da lista, nada acima do limite do modo). O modo que não aceita (o Gungame, cuja arma vem do nível) mostra o motivo e usa o loadout fixo dele. Os modos atuais continuam passando nos testes." `
            "- Onde salvar: no navegador (como o Q1) ou numa conta.`n- Limites de poder por modo (por exemplo, sem lançador nem arma de elite fora do kit, ou ""pontos"" por item).`n- Quantos conjuntos por jogador." `
            "**Situação: depois.** Não é para agora. Cada modo declara em ``ArenaRules`` se aceita loadout próprio (``loadout`` já é por modo; falta o campo que diz sim ou não)." `
            "Item do ``ROADMAP.md``: Q2. Ainda não há desenho em ``docs/design/``; o item entrou no roadmap pelo PR #12."
    }
)

# Issues que já existem (qualquer estado): o título manda.
$existing = @{}
foreach ($e in (gh issue list --repo $repo --state all --limit 200 --json number,title | ConvertFrom-Json)) {
    $existing[$e.title] = $e.number
}

foreach ($l in $labels) {
    if ($Create) { gh label create $l.name --repo $repo --color $l.color --description $l.description --force }
    else { Write-Host "gh label create $($l.name) --repo $repo --color $($l.color) --description ""$($l.description)"" --force" }
}

$numbers = @{}
foreach ($i in $issues) {
    if ($existing.ContainsKey($i.title)) {
        $numbers[$i.key] = $existing[$i.title]
        Write-Host "já existe: #$($existing[$i.title]) $($i.title)"
        continue
    }
    if (-not $Create) {
        Write-Host "gh issue create --repo $repo --title ""$($i.title)"" --label $($i.labels) $(if ($i.assignee) { "--assignee $($i.assignee)" }) --body-file <...>"
        $numbers[$i.key] = "?"
        continue
    }
    # `{{M4}}` e os outros viram o número; chave de issue que ainda não existe fica como está.
    $body = $i.body
    foreach ($k in $numbers.Keys) { $body = $body.Replace("{{$k}}", "$($numbers[$k])") }
    $file = New-TemporaryFile
    [IO.File]::WriteAllText($file.FullName, $body, (New-Object Text.UTF8Encoding($false)))
    $args2 = @("issue", "create", "--repo", $repo, "--title", $i.title, "--label", $i.labels, "--body-file", $file.FullName)
    if ($i.assignee) { $args2 += @("--assignee", $i.assignee) }
    $url = gh @args2
    Remove-Item $file.FullName
    Write-Host $url
    $numbers[$i.key] = [int]($url -split "/")[-1]
}

# Dependências que apontam para uma issue criada depois (por exemplo F3 -> M4): troca o `{{chave}}`
# pelo número real nas issues recém-criadas.
if ($Create) {
    foreach ($i in $issues) {
        $n = $numbers[$i.key]
        $now = gh issue view $n --repo $repo --json body | ConvertFrom-Json
        $fixed = $now.body
        foreach ($k in $numbers.Keys) { $fixed = $fixed.Replace("{{$k}}", "$($numbers[$k])") }
        if ($fixed -ne $now.body) {
            $file = New-TemporaryFile
            [IO.File]::WriteAllText($file.FullName, $fixed, (New-Object Text.UTF8Encoding($false)))
            gh issue edit $n --repo $repo --body-file $file.FullName | Out-Null
            Remove-Item $file.FullName
        }
    }
}
