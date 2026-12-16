# Decisões

Uma nota por decisão que muda como o projeto funciona. Nome do arquivo: `NNNN-assunto.md`
(numeração crescente). Notas não se apagam: se a decisão mudar, escreva uma nota nova e marque a antiga
como substituída.

Formato:

```md
# NNNN. Título curto

- Data: AAAA-MM-DD
- Situação: aceita | substituída por NNNN

## Contexto
Qual problema ou escolha existia.

## Decisão
O que foi decidido, em frases diretas.

## Consequências
O que isso muda, o que fica mais fácil ou mais difícil.
```

Decisões de produto marcadas "Em aberto" no `ROADMAP.md` são das pessoas. Só viram nota depois que
elas decidem.

## Lista

- [0001](0001-respawn-same-player.md): renascer no mesmo `Player`
- [0002](0002-deathmatch-rules.md): regras do Deathmatch e do Team Deathmatch
- [0003](0003-name-tags.md): nome acima da cabeça
- [0004](0004-agent-workflow.md): fluxo de trabalho com agentes
- [0005](0005-deathmatch-overtime.md): overtime no Deathmatch e no Team Deathmatch (substitui a regra de empate da 0002)
- [0006](0006-home-hosting.md): IP público automático e renovação do UPnP para hospedar em casa
- [0007](0007-gungame-rules.md): regras do Gungame
- [0008](0008-augments.md): augments estilo roguelike (1 de 3 entre as rodadas, escondidos dos adversários)
- [0009](0009-bots.md): bots de jogo na arena (jogador sem cliente, navegação, estados, medidas)
- [0010](0010-hand-made-maps.md): mapas feitos à mão (`mapGen.layout`), mapas por modo e escolha do anfitrião
- [0011](0011-story-mode.md): modo história do Gabriel dentro das `ArenaRules`
- [0012](0012-augments-option.md): augments como opção da sala, em qualquer modo
- [0013](0013-networking.md): conexão sem configuração (sinalização em Cloudflare Workers, Trystero como plano B, convite com segredo)
