# 0003. Nome acima da cabeça

- Data: 2026-12-15 (registrada; decidida no item Q1 do `ROADMAP.md`)
- Situação: aceita

## Contexto

O jogo só mostrava o nome de quem era do seu time. Em modos como o free for all e o Deathmatch, é
preciso saber quem é quem.

## Decisão

- Uma opção nas configurações escolhe: **ninguém**, **só do time** ou **todos**. O padrão é **todos**.
- Colegas de time aparecem em **ciano** e inimigos em **vermelho**.
- A opção é salva no navegador e vale em todos os modos. Espectadores também veem os nomes.

## Consequências

- Só mexe no cliente (`client/src/objects/player.ts`, `client/src/config.ts`).
- Commit: c2d086f8.
