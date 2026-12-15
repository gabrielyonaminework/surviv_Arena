# Cria os labels e uma issue para cada item aberto do ROADMAP.md.
#
# NÃO rode antes de o dono ligar as Issues (Settings > General > Features > Issues).
# Rode uma vez só: não checa se a issue já existe. Precisa do `gh` logado com permissão no repositório.
#
#   pwsh scripts/roadmap-to-issues.ps1            # só mostra o que criaria
#   pwsh scripts/roadmap-to-issues.ps1 -Create    # cria de verdade
#
# Depois de criar, troque os nomes em "Dependências" pelos números das issues (#N) e feche
# na mão o que o ROADMAP.md já marca como feito.

param([switch]$Create)

$ErrorActionPreference = "Stop"
$repo = "gabrielyonaminework/surviv_Arena"

$labels = @(
    @{ name = "roadmap"; color = "1d76db"; description = "Item do ROADMAP.md" },
    @{ name = "mode"; color = "0e8a16"; description = "Modo de jogo novo" },
    @{ name = "foundation"; color = "5319e7"; description = "Peça que mais de um modo usa" },
    @{ name = "tech-debt"; color = "fbca04"; description = "Backlog técnico" },
    @{ name = "bug"; color = "d73a4a"; description = "Algo não funciona como deveria" }
)

function Body($goal, $deps, $done, $open, $decided) {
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
"@
}

$issues = @(
    @{
        title  = "M2. Gungame gradual"
        labels = "roadmap,mode"
        body   = Body `
            "Cada abate troca a arma do jogador pela próxima de uma lista; vence quem fizer o abate com a última." `
            "F1 (renascimento) e F2 (estrutura de modos): já feitos." `
            "Um modo ``gungame`` no lobby, declarado como ``ArenaRules``, em que cada abate avança a arma e o abate com a última arma vence a partida." `
            "- Lista e ordem das armas.`n- Quantos abates por nível.`n- Se morrer (ou morrer para faca) rebaixa o nível.`n- Se o loadout de colete, capacete e cura é fixo." `
            "Nenhuma ainda."
    },
    @{
        title  = "M3. Augments estilo roguelike"
        labels = "roadmap,mode"
        body   = Body `
            "Entre as rodadas, cada jogador escolhe 1 de 3 melhorias que se acumulam durante a partida." `
            "F2 (feito). Pode usar o renascimento (F1), mas também funciona por rodadas, como a Arena atual." `
            "Entre as rodadas o jogador vê 3 augments, escolhe 1 e o efeito vale até o fim da partida." `
            "- Catálogo de augments (atributos, armas, habilidades).`n- Quando a escolha aparece (entre rodadas, a cada N abates).`n- Se os adversários veem os augments escolhidos.`n- Raridades." `
            "Nenhuma ainda."
    },
    @{
        title  = "F3. Bots"
        labels = "roadmap,foundation"
        body   = Body `
            "Bots de jogo feitos do zero (a opção ``bot`` do servidor só serve para teste de carga e a pasta ``bot/`` é um bot do Discord). Peças: jogador sem cliente (o ``Player`` hoje exige um ``Client``), navegação pelo mapa desviando de obstáculos, percepção (ver inimigos e itens), mira e tiro com erro ajustável, estados de comportamento (patrulhar, perseguir, atacar, fugir, curar). Os bots rodam no worker do anfitrião." `
            "F2 (feito)." `
            "Numa sala de arena, o anfitrião adiciona bots num time; eles andam, atiram e morrem; o tick com o número alvo de bots fica abaixo do limite definido. Medir o tick (``arenaNetStats()``) com 1, 5 e 20 bots." `
            "- Quantos bots ao mesmo tempo (as campanhas pedem hordas).`n- Níveis de dificuldade." `
            "Nenhuma ainda."
    },
    @{
        title  = "M4. Arena PvE"
        labels = "roadmap,mode"
        body   = Body `
            "Os jogadores contra bots, em ondas ou rodadas." `
            "F2 (feito) e F3 (bots)." `
            "Uma sala em que os jogadores enfrentam bots por ondas ou rodadas, com vitória e derrota definidas." `
            "- Ondas crescentes ou rodadas fixas.`n- Dificuldade conforme o número de jogadores." `
            "Nenhuma ainda."
    },
    @{
        title  = "M5. Campanhas estilo Left 4 Dead"
        labels = "roadmap,mode"
        body   = Body `
            "Grupo cooperativo atravessa um mapa até um ponto de chegada, contra hordas de bots, com eventos e um final. Item grande: precisa de desenho próprio antes de começar (mapas, tipos de inimigo, diretor de hordas, pontos de salvamento, regras de reanimação e de derrota)." `
            "F1 (feito), F2 (feito), F3 (com hordas), mapas novos e um sistema de objetivos." `
            "Um documento de desenho aprovado pelas pessoas; depois, uma campanha jogável do início ao ponto de chegada. Quebre em várias issues depois do desenho." `
            "Tudo do desenho: mapas, inimigos, diretor de hordas, salvamento, reanimação, derrota." `
            "Nenhuma ainda."
    },
    @{
        title  = "Ready perdido: clique em Ready antes de o canal abrir é descartado"
        labels = "tech-debt,bug"
        body   = Body `
            "Quem entra e clica em Ready antes de o canal com o anfitrião abrir fica como ""não pronto"" (o clique é descartado). Guardar o clique e reenviar quando o canal abrir." `
            "Nenhuma." `
            "Clicar em Ready logo depois de entrar na sala deixa o jogador pronto assim que o canal abre." `
            "Nenhuma." `
            "Nenhuma ainda."
    },
    @{
        title  = "TURN para redes com NAT restritivo"
        labels = "tech-debt"
        body   = Body `
            "Hoje só o STUN do Google é usado; redes com NAT simétrico falham com ""P2P connection failed"". Adiado." `
            "Nenhuma." `
            "Jogadores atrás de NAT restritivo conectam usando um servidor TURN configurado." `
            "Onde hospedar o TURN e quem paga." `
            "Adiado até haver necessidade."
    },
    @{
        title  = "IP residencial muda: atualizar arenaPublicUrl automaticamente"
        labels = "tech-debt"
        body   = Body `
            "Hoje é preciso atualizar ``arenaPublicUrl`` à mão e reiniciar a API quando o IP residencial muda." `
            "Nenhuma." `
            "Quando o IP muda, o link de convite passa a usar o novo endereço sem reiniciar a API à mão." `
            "Nenhuma." `
            "Nenhuma ainda."
    },
    @{
        title  = "UPnP da porta 3000 expira em 12 h: renovar automaticamente"
        labels = "tech-debt"
        body   = Body `
            "A abertura da porta 3000 por UPnP expira em 12 h. Renovar enquanto o servidor roda." `
            "Nenhuma." `
            "O servidor renova a abertura da porta antes de expirar e continua acessível por mais de 12 h." `
            "Nenhuma." `
            "Nenhuma ainda."
    }
)

foreach ($l in $labels) {
    $cmd = "gh label create $($l.name) --repo $repo --color $($l.color) --description ""$($l.description)"" --force"
    if ($Create) { gh label create $l.name --repo $repo --color $l.color --description $l.description --force }
    else { Write-Host $cmd }
}

foreach ($i in $issues) {
    if ($Create) {
        gh issue create --repo $repo --title $i.title --label $i.labels --body $i.body
    }
    else {
        Write-Host "gh issue create --repo $repo --title ""$($i.title)"" --label $($i.labels) --body <...>"
    }
}
