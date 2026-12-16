# 0012. Conexão sem configuração: sinalização em Cloudflare, Trystero como plano B

- Data: 2026-12-15 (item D1 do `ROADMAP.md`, issue #24)
- Situação: aceita

## Contexto

Os amigos entravam por `http://<IP público>:3000`, com a porta aberta no roteador por UPnP. O jogo já passa por WebRTC
direto entre os navegadores; o servidor da casa só entregava a página e a sinalização (`/arena_signal`). Isso exige
roteador com UPnP, IP público sem CGNAT, porta aberta, e expõe a casa de quem hospeda. A pesquisa e as alternativas (A a F)
estão em `docs/design/networking.md`. O UPnP também não achava o roteador desta casa: o multicast SSDP saía pela interface
errada (adaptadores virtuais).

## Decisão

Aprovada pelo usuário:

- **Caminho principal, E**: cliente estático em HTTPS + sinalização mínima própria em Cloudflare Workers com Durable
  Objects + STUN. Sem porta aberta, sem UPnP, sem firewall. O custo esperado é zero nas faixas grátis.
- **Plano B, D**: adaptador Trystero atrás da mesma interface de sinalização, escolhido por configuração. Não precisa de
  conta nem de servidor do projeto, mas depende de relays públicos que ninguém garante.
- **A (servidor local + UPnP)** fica como alternativa avançada. O SSDP foi consertado para valer para ela.
- Conta Cloudflare **nova do projeto**, com as duas pessoas como admins. O projeto passa a operar o Worker.
- App: **PWA primeiro**, Tauri depois só se pedirem o `.exe`. O convidado não precisa de `.exe`. Se houver `.exe`, a
  assinatura é pela SignPath Foundation.
- **TURN**: começar sem. A tela mostra o caminho e o motivo da falha, e `arenaNetStats()` guarda os candidatos ICE; o TURN
  da Cloudflare liga se aparecer falha real (#27).
- **Convite** com código maior e segredo no link.

O que entrou no código, sem depender da conta Cloudflare:

- `SignalTransport` (`client/src/arena/signal/`): interface com três implementações, `HttpSignalTransport` (servidor
  local), `WorkerSignalTransport` (Worker) e `TrysteroSignalTransport` (plano B, carregado sob demanda). O transporte é
  escolhido pela query da página, `?signal=http|worker|trystero` (`&signalUrl=` para o endereço do Worker ou de um relay
  próprio do Trystero). O padrão continua `http` até existir um Worker no ar; um build com `VITE_ARENA_SIGNAL_URL` passa a
  usar o Worker por padrão. O link de convite leva o transporte do anfitrião.
- `workers/signal/`: Worker + `SignalRoom` (um Durable Object por sala, WebSockets com hibernação) e `IpLimiter`. Mesmo
  protocolo de `server/src/arenaSignal.ts`. Limites: 16 kB por mensagem, 200 mensagens por segundo por socket, 30
  conexões e 10 salas por minuto por IP, 9 convidados por sala, 30 s para dizer `host` ou `join`, sala expira em 6 h.
  CORS só para as origens de `ALLOWED_ORIGINS`. `wrangler.toml` sem account id e sem segredo. Testes no runtime do Workers
  (`@cloudflare/vitest-plugin`, Miniflare), sem login e sem deploy.
- Convite: código de 8 caracteres (40 bits) sorteado com `crypto.randomInt` (servidor local) ou `crypto.getRandomValues`
  (Worker e Trystero), no lugar de 5 caracteres com `Math.random`. O segredo (16 bytes) nasce no navegador do anfitrião e vai
  só no `#s=...` do link, que o navegador não manda a nenhum servidor. A sinalização recebe apenas o SHA-256 dele
  (`auth`) e recusa (`invalid_secret`) quem não manda o mesmo. No Trystero o `auth` é a senha da sala. Cliente e anfitrião
  trocam a versão do build (início do commit) e avisam na tela quando diferem.
- Diagnóstico: o lobby mostra o transporte em uso e, quando o WebRTC falha, o motivo provável (sem candidato srflx: o STUN não
  respondeu; só srflx: rede fechada, precisa de TURN; relay que também falhou).
- UPnP: a busca SSDP sai por cada interface IPv4 privada ativa (`setMulticastInterface`), com a primeira resposta valendo.

## Consequências

- Quem hospeda não precisa mais abrir porta nem ter IP público para usar o Worker. O que falta para isso valer na prática é
  a conta Cloudflare: criar a conta, `wrangler deploy` do Worker, colocar a origem do cliente em `ALLOWED_ORIGINS` e publicar
  o cliente estático com `VITE_ARENA_SIGNAL_URL` (passo a passo em `HOSTING.md`, "Signaling on Cloudflare"). Também faltam o
  cliente que funciona sem `/api`, o PWA com `?autohost=1` e o Tauri.
- O projeto passa a operar um serviço. Se a conta cair, o plano B (`?signal=trystero`) e o servidor local seguem funcionando;
  partidas em andamento não dependem da sinalização.
- O IP do anfitrião continua visível aos convidados (inerente ao P2P sem relay); um modo "só relay" fica para quando houver TURN.
- O segredo do convite vale contra quem só adivinha o código. Quem espia o servidor local em `http` (sem TLS) vê o hash e pode
  usá-lo para entrar; com o Worker (`wss`) isso não ocorre.
- O Trystero abre mais uma conexão WebRTC entre os pares só para os apertos de mão, e uma senha errada termina em "Room not
  found" depois de 20 s, sem `invalid_secret`. Depende de relays públicos.
- O aviso de versão não impede a entrada: só avisa.
