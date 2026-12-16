# Rede e distribuição: app Windows portátil e conexão sem configuração

- Situação: **proposta, aguardando decisão do usuário**. É só pesquisa e desenho. Nenhum código do jogo, roteador, firewall ou
  serviço foi alterado.
- Item do roadmap: D1 em `ROADMAP.md`.
- Data da pesquisa: 2026-12-15. Preços e limites de serviços mudam: confira a fonte antes de decidir.
- Como ler: a seção 1 é o resumo de uma página. A seção 2 diz por que o UPnP não respondeu e como conferir. A seção 3 resume o que
  a pesquisa achou. A seção 4 descreve as arquiteturas, a 5 compara, a 6 recomenda e a 7 lista o que **só o usuário decide**.
  As fontes estão na seção 9. Onde um número não vem de uma fonte, o texto diz "suposição" ou "não verificado".

## 1. Resumo de uma página

**O objetivo.** Um `.exe` portátil: quem abre já vê o lobby e fica pronto para receber convidados, igual para qualquer pessoa,
com o menor custo e a maior segurança possível. Sem endereço fixo: o app descobre o convite e mostra com botão de copiar.

**O fato que muda tudo.** Na arena, o **jogo** já passa por WebRTC direto entre os navegadores (`ARENA.md`). A porta 3000 do
roteador só serve para duas coisas: entregar a página do jogo (HTML e JS) e a sinalização `/arena_signal` (troca de oferta e
resposta WebRTC, texto pequeno). Hoje o convidado precisa abrir `http://<IP público>:3000` porque a página e a sinalização vêm do
servidor de quem hospeda. Se a página e a sinalização vierem de outro lugar, **ninguém precisa abrir porta no roteador**. O
WebRTC já fura o NAT com STUN (hoje só o `stun:stun.l.google.com:19302`, sem TURN).

**Por que o UPnP falhou (medido nesta máquina).** O roteador (`MiniUPnPd 2.1`, UPnP IGD v1) **responde** à busca SSDP quando o
socket sai pela Ethernet (`192.168.15.100`). Sem escolher a interface, a busca não tem resposta. Foi igual com PowerShell e com
`dgram` do Node, que é o que `server/src/api/upnp.ts` usa. A causa mais provável: o multicast `239.255.255.250` sai pela
interface de menor métrica, e aqui há adaptadores virtuais (TAP do OpenVPN com métrica 1, Tailscale com 5, Hyper-V/WSL). É um
defeito do cliente UPnP do projeto, não do roteador. O próprio código tem um comentário `shortcut:` sobre isso. Seção 2.

**Recomendação (a decidir):**

- **Caminho principal, E:** cliente estático em hospedagem grátis (HTTPS) + sinalização mínima própria em Cloudflare Workers com
  Durable Objects (o protocolo atual de `arenaSignal.ts` portado) + STUN, e TURN do Cloudflare só se precisar. O app Windows é uma
  casca fina (primeiro um PWA instalável, depois, se valer, Tauri) que abre o lobby e cria a sala sozinha. Convidado só precisa de
  um navegador e do link. Custo esperado: US$ 0 nas faixas grátis. Sem porta aberta, sem UPnP, sem firewall.
- **Plano B, D:** a mesma interface de sinalização com um adaptador Trystero (relays Nostr/MQTT públicos), sem conta e sem servidor
  do projeto. Mais frágil (serviços de terceiros sem garantia), mas funciona se o Cloudflare ou a conta sumirem.
- **Independente das duas:** consertar o UPnP (busca SSDP por interface) é um PR pequeno e vale para quem hospeda servidor local
  (A). Fica como modo "avançado".

**O que falta decidir** (seção 7): conta Cloudflare (de quem), app (PWA ou Tauri), assinatura de código, TURN, se o convidado
precisa do `.exe`, e se aceitamos que o IP do anfitrião apareça para os convidados (é inerente ao P2P sem relay).

**O que não foi possível confirmar nesta sessão:** o IP WAN do roteador (para descartar CGNAT) e a lista de mapeamentos atuais. A
consulta SOAP ao roteador foi bloqueada pela política de segurança da sessão e não foi repetida. A seção 2.3 traz como o usuário
confere em 1 minuto.

## 2. Diagnóstico provável do UPnP

### 2.1 O que foi medido (somente leitura, em 2026-12-15, nesta máquina)

| Verificação | Resultado |
|---|---|
| Interface principal | `Ethernet` 192.168.15.100, gateway 192.168.15.1, perfil de rede Private |
| Outras interfaces IPv4 | `vEthernet (Default Switch)` 172.19.144.1, `vEthernet (WSL)` 172.21.48.1, `Tailscale` 169.254.83.107, `OpenVPN Connect DCO` e `Conexão Local 2` (TAP) com 169.254.x.x (desconectados) |
| Serviços | `SSDPSRV` rodando; `upnphost` parado; o serviço `Tailscale` está **rodando** e o adaptador está "Up" (o relato era "parado") |
| Métrica de interface | `Conexão Local 2` (TAP) = 1, `Tailscale` = 5, `Ethernet` = 25, vEthernet = 5000 |
| Rotas `224.0.0.0/4` (rota + interface) | TAP 257, Ethernet 281, OpenVPN 281, loopback 331, vEthernet 5256 |
| Firewall do Windows | `AllowUnicastResponseToMulticast` = NotConfigured (padrão: permite a resposta); regras SSDP/UPnP de entrada ativas no perfil Private |
| Busca SSDP **sem** escolher interface (PowerShell) | **sem resposta** em 3 s |
| Busca SSDP **sem** escolher interface (`dgram` do Node, como o `upnp.ts`) | **sem resposta** em 2,5 s |
| Busca SSDP **com** `bind` e interface de saída = 192.168.15.100 (PowerShell e Node) | **resposta** de 192.168.15.1 |
| Busca unicast direta a 192.168.15.1:1900 | **resposta** |
| Resposta do roteador | `SERVER: Ubuntu/saucy UPnP/1.1 MiniUPnPd/2.1`, `LOCATION: http://192.168.15.1:36826/rootDesc.xml` |
| Serviços anunciados (`ssdp:all`) | `InternetGatewayDevice:1`, `WANDevice:1`, `WANConnectionDevice:1`, `WANIPConnection:1`, `WANPPPConnection:1`, `WANCommonInterfaceConfig:1`, `Layer3Forwarding:1` |
| IP público (serviço web) | 179.181.68.250 (fora de 100.64.0.0/10, então não é o endereço de CGNAT típico) |
| IPv6 | nenhum endereço IPv6 global na Ethernet |

### 2.2 Conclusão

1. O UPnP do roteador **está ligado e responde**. O que falha é a busca SSDP do cliente, que não escolhe a interface de saída.
2. Com várias interfaces, o Windows manda o multicast pela rota de menor métrica efetiva (rota + interface). Aqui o TAP
   desconectado (257) ganha da Ethernet (281). Fonte do comportamento: respostas de Stack Overflow sobre a escolha pela tabela de
   rotas (seção 9). **Não provei qual interface específica recebeu o pacote**; provei que escolher a Ethernet resolve.
3. O firewall do Windows não é a causa nesta máquina: a resposta chega quando a interface é a certa, com as mesmas regras.
4. `HOSTING.md` sugere `gatewayUrl` como contorno. Aqui seria frágil: a porta do `LOCATION` (36826) parece aleatória e pode
   mudar quando o roteador reinicia (**suposição**: não reiniciei o roteador para ver).
5. O roteador só anuncia **IGD v1** (`WANIPConnection:1` e `WANPPPConnection:1`). O cliente do projeto já aceita os dois. O
   serviço PPP sugere que a conexão é PPPoE.
6. O amigo ter recebido timeout pode ser só a **abertura ter expirado** (lease de 12 h, `arenaUpnp` é desligado por padrão) ou o
   IP ter mudado. Isso eu não consegui confirmar.

### 2.3 Como o usuário confere (somente leitura)

No PowerShell, sem mudar nada. O primeiro bloco repete a medição acima:

```powershell
$igd = 'urn:schemas-upnp-org:device:InternetGatewayDevice:1'
foreach ($bind in @($null, '192.168.15.100')) {
    $c = New-Object System.Net.Sockets.UdpClient
    if ($bind) {
        $ip = [System.Net.IPAddress]::Parse($bind)
        $c.Client.Bind((New-Object System.Net.IPEndPoint($ip, 0)))
        $c.Client.SetSocketOption('IP', 'MulticastInterface', $ip.GetAddressBytes())
    } else {
        $c.Client.Bind((New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)))
    }
    $c.Client.ReceiveTimeout = 3000
    $m = "M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: $igd`r`n`r`n"
    $b = [Text.Encoding]::ASCII.GetBytes($m)
    [void]$c.Send($b, $b.Length, '239.255.255.250', 1900)
    $ep = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Any, 0)
    try { $r = $c.Receive([ref]$ep); "bind=$bind -> resposta de $($ep.Address)" } catch { "bind=$bind -> sem resposta" }
    $c.Close()
}
```

Para descartar CGNAT: abra a página de status do roteador (Vivo, normalmente `http://192.168.15.1`) e compare o **IP WAN** com o
IP público que um serviço como o ipify mostra (hoje 179.181.68.250). Iguais: não há CGNAT. Diferentes, ou WAN dentro de
`100.64.0.0/10`, `10.x`, `172.16-31.x` ou `192.168.x`: há CGNAT, e nenhum port forward ou UPnP resolve (fontes na seção 9).
No mesmo lugar, veja se existe a regra de redirecionamento da porta 3000 e se ela tem prazo.

### 2.4 O que o conserto precisaria (não feito aqui)

- Enviar o `M-SEARCH` **uma vez por interface IPv4 privada ativa** (`os.networkInterfaces()`, ignorando 169.254 e interfaces
  virtuais conhecidas), com `setMulticastInterface(<IP da interface>)`.
- Também tentar um `M-SEARCH` unicast ao gateway padrão (funcionou aqui) e aceitar a primeira resposta com serviço WAN.
- Depois de achar o `LOCATION`, falar com ele como hoje (o código já recusa host fora da rede local).
- Teste: o roteador falso de `tests/` ligado em `127.0.0.1` e um segundo "adaptador" falso.

## 3. O que a pesquisa achou

### 3.1 Como outros jogos conectam jogadores sem servidor oficial

| Jogo ou ferramenta | Como conecta | O que se aproveita aqui |
|---|---|---|
| **Left 4 Dead 2** | *Listen server* (um jogador hospeda, sem comando especial) ou servidor dedicado. O lobby da Steam junta os jogadores; servidor dedicado oficial da Valve ou da comunidade. Servidor dedicado local atrás de NAT não aparece no matchmaking público sem reserva de lobby. A Valve tem a Steam Datagram Relay (SDR), mas há relato de que ela não vale para dedicados locais. | O lobby precisa de um ponto de encontro (a Steam). Sem os servidores da Valve, sobra IP direto com porta aberta. Para nós, o "ponto de encontro" é a sinalização. |
| **Steam Networking Sockets / SDR** | Pacotes passam pela rede de backbone da Valve por padrão; isso esconde o IP e protege contra DoS; conexão direta quando possível. | É o modelo "relay quando preciso, direto quando dá" que o WebRTC com TURN também faz. Não dá para usar sem Steam. |
| **Minecraft** | "Abrir para LAN" (mesma rede), IP direto com porta 25565 aberta, ou Realms (pago, oficial). O mod **e4mc** abre um túnel reverso e dá um domínio público; o convidado usa o cliente comum. | Mostra o padrão "túnel + domínio" (nossa opção B), que funciona sem mexer no roteador. |
| **Terraria** | "Host & Play" por IP com porta 7777 aberta, ou Steam. O servidor dedicado tenta **UPnP por padrão** (há a opção `-noupnp`). | Precedente de UPnP automático embutido no app. |
| **Valheim** | Steam com UDP 2456-2457 aberto, ou `-crossplay`, que usa o **relay da PlayFab** e dá um código de entrada, sem abrir porta. | Padrão "código + relay do fornecedor": é o que queremos, com sinalização e TURN nossos. |
| **Among Us** | Servidores da Innersloth. A comunidade usa servidores privados (Impostor). | Servidor próprio mínimo é viável, mas é o que não queremos manter. |
| **Factorio** | Host por IP e UDP 34197 aberto, ou Steam. | Mesmo problema da porta aberta. |
| **Stardew Valley** | Código de convite pela Steam/GOG (não consegui abrir a wiki oficial: **não verificado**). | Código de convite curto é a UX que o usuário quer. |
| **Hamachi, Radmin VPN, ZeroTier, Tailscale** | Rede virtual: todos entram numa LAN virtual e usam IP privado dela. Hamachi grátis: 5 por rede. Radmin: só Windows, grátis. ZeroTier: grátis limitado (10 dispositivos segundo uma comparação de terceiros, confirmar). Tailscale: Personal grátis até 6 usuários. | Opção C. Cada amigo instala e entra numa conta ou rede. |
| **Parsec** | UPnP por padrão para abrir o P2P; STUN em UDP 3478; documenta que **CGNAT e NAT duplo impedem** a conexão P2P e manda abrir portas ou usar outra rota. Tem relay legado. | Confirma o padrão UPnP + STUN e o limite do CGNAT. |

### 3.2 Sinalização e descoberta sem servidor próprio (WebRTC)

| Opção | Como funciona | Riscos |
|---|---|---|
| **Trystero** | Biblioteca que usa relays públicos como ponto de encontro: Nostr, MQTT, BitTorrent, Supabase, Firebase, IPFS. A oferta (SDP) vai cifrada (AES-256-GCM, chave derivada da senha da sala) e as identidades são verificadas contra o fingerprint DTLS. Os dados de jogo não passam pelo relay. Dá para trocar a estratégia com uma linha e para escrever uma estratégia própria. | Depende de relays de terceiros sem garantia: o padrão do Nostr usa dezenas de relays (cerca de 48, com redundância 5, segundo uma issue) e já houve operador cujo relay caiu pelo volume de eventos do Trystero. Sem autenticação de quem entra além da senha. Usa WebCrypto (`crypto.subtle`), que só existe em **contexto seguro**: a página precisa ser HTTPS ou `localhost`, e `http://<IP>:3000` não serve. |
| **PeerJS Cloud** | Servidor de sinalização público grátis da PeerJS. | Serviço único de terceiros, sem SLA (não pesquisei os limites atuais: **não verificado**). Melhor autohospedar o `peerjs-server`. |
| **Cloudflare Workers + Durable Objects** | Uma instância (DO) por sala, WebSocket com hibernação. A faixa grátis do Workers tem 100 mil requisições por dia; Durable Objects com SQLite estão liberados no plano grátis. | Conta e deploy do projeto. Limites do plano grátis podem mudar. Como o WebSocket conta nas requisições, **confirmar** na página de preços antes de contar com o grátis. |
| **Código de sala** | O que já existe: 5 caracteres de um alfabeto de 32, **33,5 milhões** de combinações, sorteados com `Math.random` em `arenaSignal.ts`. | Dá para adivinhar com tentativas (há rate limit por IP). Quem tem o código entra na sala até lotar. Melhor: código maior ou segredo no link, gerado com `crypto.getRandomValues`. |
| **Copiar e colar a oferta (manual)** | O anfitrião gera um texto/QR com a oferta, o convidado devolve a resposta. Zero serviço. | UX ruim (dois passos de ida e volta), serve só como último recurso. |

Riscos comuns: serviço público que some; abuso (spam de salas); privacidade. O **IP vaza para o outro peer**: o ICE troca
candidatos com o IP público (e, em rede local, o IP privado; o Chrome troca o IP local por um nome mDNS, o que não protege o IP
público). Só um TURN em modo "só relay" esconde o IP, ao custo de banda do relay.

### 3.3 NAT traversal: STUN, TURN, IPv6, CGNAT

- **STUN basta** quando pelo menos um lado tem NAT que preserva o mapeamento (cone). O ICE tenta direto, depois reflexivo, depois
  relay. Hoje há só STUN do Google; `ARENA.md` já diz que NAT restritivo pode dar "P2P connection failed".
- **TURN é preciso** quando os dois lados têm NAT simétrico, firewall que bloqueia UDP, ou CGNAT simétrico (comum em 4G). Não
  medi a proporção: o jogo já mostra o caminho de cada jogador (LAN, direta ou TURN) e `arenaNetStats()` no console; dá para
  juntar essas medições com os amigos antes de investir em TURN.
- Já existe o gancho: `localStorage["survev_arena_ice_servers"]` troca a lista de servidores ICE sem recompilar
  (`arenaSession.ts`, `getIceServers`).

| Opção de TURN | Custo e limite | Observação |
|---|---|---|
| **Cloudflare Realtime TURN** | US$ 0,05 por GB enviado do relay ao cliente; **1.000 GB grátis** antes de cobrar. STUN `stun.cloudflare.com` grátis e ilimitado. Portas 3478, 5349, 443 e 80 (passa por firewalls estritos). | As credenciais são geradas por uma chave da conta (um segredo): é preciso um backend (um Worker) que gere credenciais curtas por usuário. O relay só vê pacotes cifrados (DTLS). |
| **Open Relay (Metered)** | 20 GB grátis por mês, portas 80 e 443, TURN e TURNS. | Exige conta e uma chave de API que iria no cliente (exposta). |
| **Twilio (Network Traversal)** | Pago por GB | Não pesquisei o preço atual: **não verificado**. |
| **coturn próprio** | Uma VPS com IP público (custo típico de poucos dólares por mês, **não verificado**) | Você opera e atualiza. Credenciais por HMAC com segredo compartilhado. |

Suposição de consumo, para dar ordem de grandeza: se um convidado em relay usasse 100 kB/s, seriam 0,36 GB por hora, e 1.000 GB
grátis dariam cerca de 2.700 horas de convidado em relay por mês. O número real vem de `arenaNetStats()`.

- **IPv6:** com IPv6 nos dois lados não há NAT e o ICE usa candidatos v6, mas o firewall do roteador costuma bloquear entrada não
  solicitada. O hole punching do ICE (os dois lados enviam ao mesmo tempo) costuma passar por um firewall com estado. Esta máquina
  **não tem IPv6 global** na Ethernet.
- **CGNAT no Brasil:** a operadora põe vários clientes atrás de um IPv4 público; a porta aberta existe só no roteador e não chega
  à internet (fontes na seção 9). UPnP e port forward não funcionam. Redes móveis 4G costumam estar sempre atrás de CGNAT
  (**suposição** de conhecimento geral; não medi Vivo, Claro nem TIM). WebRTC com STUN funciona na maioria dos casos mesmo assim,
  e TURN cobre o resto. É mais um motivo para não depender de porta aberta no anfitrião.

### 3.4 UPnP, NAT-PMP e PCP

- **Por que o UPnP pode não responder:** (1) multicast sai pela interface errada (**é o caso aqui**); (2) firewall do Windows
  barra a resposta ou a descoberta em rede Public; (3) o roteador só atende a LAN principal, ou aceita mapear só para o IP de quem pede
  (o "modo seguro" do MiniUPnPd, citado como configuração possível; **não verificado neste roteador**); (4) IGD v1 x v2 (v2 tem `AddAnyPortMapping` e o serviço IPv6
  `WANIPv6FirewallControl`; o roteador daqui só anuncia v1); (5) erros do roteador, como 725 (só lease permanente, o cliente do
  projeto já trata) e 718 (porta em uso); (6) CGNAT ou NAT duplo: o mapeamento existe e não adianta; (7) a porta do `LOCATION`
  muda a cada reinício.
- **Alternativas:** NAT-PMP (RFC 6886, UDP 5351, simples) e PCP (RFC 6887, sucessor, com IPv6). O MiniUPnPd também implementa as
  duas. Roteadores domésticos Vivo/Askey/Mitrastar: **não pesquisei o suporte de cada modelo**; o que apareceu aqui foi MiniUPnPd
  2.1, que declara NAT-PMP e PCP no projeto, mas isso depende de como o fabricante compilou e configurou.
- **Segurança do UPnP:** qualquer programa da rede local pode abrir portas sem autenticação (malware faz isso). Um UPnP
  exposto à internet é grave. **CallStranger (CVE-2020-12695)** é um SSRF no `SUBSCRIBE` do UPnP (DDoS, exfiltração, varredura
  da rede interna); a mitigação é não expor o UPnP à internet e atualizar o firmware. O autor do MiniUPnP também avisa que
  implementações antigas tiveram falhas e que SSDP/SOAP só devem ser alcançáveis da LAN. O app só **fala** com o roteador (o
  cliente já recusa descrição fora da LAN), mas abrir uma porta deixa o servidor local exposto à internet inteira.

### 3.5 Empacotar como app Windows

| Opção | Tamanho | Atualização | Assinatura / SmartScreen | Observações |
|---|---|---|---|---|
| **PWA instalável** (Edge/Chrome "Instalar app") | 0 MB extra | O navegador atualiza sozinho a cada visita | Sem executável: **sem SmartScreen** | Janela própria e ícone no menu iniciar. Não faz o "duplo clique no .exe". Precisa de HTTPS (ou localhost). |
| **Tauri 2** (WebView2) | Fontes citam de 2 a 10 MB de instalador; usa o WebView2 do sistema (vem no Windows 11 e quase todo Windows 10; o instalador de bootstrap tem cerca de 2 MB) | Plugin de atualização próprio (chave de assinatura própria, separada da do Windows) | Documentação do Tauri: assinatura é exigida para evitar o aviso do SmartScreen; o **Smart App Control** do Windows 11 bloqueia app sem assinatura mesmo fora do navegador | Backend em Rust (toolchain a mais). O WebView2 é Chromium: WebRTC e Web Worker funcionam (**não testei aqui**). Memória ocupada por app similar à do Electron (uma fonte diz só 5% menos). |
| **Electron** | Cerca de 100 a 150 MB | `electron-updater` | Mesmo requisito de assinatura | Traz o Chromium e o Node (dá para embutir o servidor Node). Você precisa publicar patches do Chromium. Instalador grande. |
| **Node SEA** (executável único) + navegador do sistema | Binário do Node mais os arquivos embutidos (assets e VFS embutido, este ainda "early development" no Node 26.9). Tamanho: **não medi** | Você escreve | Sem assinatura o executável roda, mas o SmartScreen avisa | Sobe o servidor em `127.0.0.1` e abre o navegador padrão. Se escutar fora do loopback, o Windows pergunta sobre o firewall. É o que mantém a opção A. |
| **Servidor local embutido** (qualquer casca) | + Node + Caddy/Hono | | | Só faz sentido nas opções A e B. Nas opções D, E e F **não precisa de servidor**: o anfitrião já roda dentro do navegador. |

**Assinatura de código (cada opção de executável precisa):**

- **Azure Artifact Signing** (antigo Trusted Signing): cerca de US$ 9,99 por mês (plano básico, até 5.000 assinaturas por mês);
  segundo fontes, indivíduo só nos EUA e Canadá e organização em EUA, Canadá, UE e Reino Unido. **Provavelmente não vale para
  pessoa física no Brasil** (confirmar).
- **SignPath Foundation:** assinatura grátis para projetos de código aberto (precisa repositório público, licença aberta e sem
  componente proprietário; o certificado sai em nome da fundação). O fork é GPL-3.0, então em tese qualifica (**confirmar**).
- **Certificado OV** comercial: custo varia; um EV não elimina mais o aviso do SmartScreen desde 2024 (fonte de terceiros).
  Reputação ainda precisa ser construída.
- **Sem assinar:** o usuário clica em "Mais informações" e "Executar assim mesmo". Se o Smart App Control estiver ligado, nem isso.

**Firewall do Windows na primeira execução:** o diálogo aparece quando um programa **escuta** conexões de entrada. Nas opções D, E e
F o app só faz conexões de saída (HTTPS e WebRTC/UDP). Se o processo `msedgewebview2.exe` ou o navegador do usuário gera o diálogo
para as portas UDP do WebRTC, isso **não verifiquei**; os navegadores principais já têm regra criada na instalação.

**Ponto de atenção da versão:** anfitrião e convidado precisam rodar a mesma versão do cliente (protocolo e regras). Se o app
embute o cliente e o convidado abre o site, as versões podem divergir. Duas saídas: o app carrega o cliente do mesmo site que os
convidados (sempre a última versão), ou o handshake compara a versão e avisa "atualize". Não verifiquei se o `hello` atual
compara versões.

### 3.6 Segurança de cada caminho

| Caminho | Superfície exposta | IP exposto | HTTPS | Autenticação da sala | DoS | Atualização |
|---|---|---|---|---|---|---|
| **A** servidor local + UPnP/porta | **Alta**: o Caddy escuta em `0.0.0.0:3000` e repassa `/api/*`, `/team_v2` e `/arena_signal` para a API inteira (conta, estatísticas se o banco estiver ligado). Qualquer scanner da internet vê a porta. UPnP aberto pelo app. | IP residencial público a todos que abrem o link | Não (HTTP simples: nada de `crypto.subtle`, nada de área de transferência no convidado) | Só o código de 5 letras | O anfitrião absorve (banda e CPU da casa) | Você, manualmente |
| **B** túnel (cloudflared, Funnel) | Média: o túnel só publica o servidor local; a casa não abre porta | Escondido do **site** (o tráfego do jogo ainda é P2P e mostra o IP aos peers) | Sim (a ponta do túnel) | Código; no quick tunnel dá para restringir por e-mail (OTP) | O túnel absorve parte (limites: 200 requisições simultâneas, sem SSE) | `cloudflared` é outro binário a manter |
| **C** VPN de jogo | Baixa: ninguém de fora da rede virtual alcança a porta | Só IPs virtuais para quem está na rede | Não é necessário (rede cifrada) | Quem entra na rede (convite da conta) | Só membros | Cliente do VPN |
| **D** Trystero | Nenhuma porta aberta; relays públicos veem metadados | IP público trocado entre os peers | Sim (hospedagem estática HTTPS) | Senha da sala (deriva a chave que cifra a oferta) | Relays públicos podem ser inundados (já houve relay que caiu) | Site estático |
| **E** sinalização própria no Cloudflare | Nenhuma porta aberta; o Worker é a única superfície, sob nossa regra (rate limit, tamanho de mensagem, token do anfitrião) | IP público trocado entre os peers (opcional: relay) | Sim | Segredo no link + token do anfitrião, em código maior | O Cloudflare absorve; limites por IP nossos | Deploy do site (CI), PWA atualiza sozinho |
| **F** (E + app Tauri) | Igual a E; mais: o app tem IPC nativo, então **não carregar site remoto com permissões** | Igual a E | Sim | Igual a E | Igual a E | Atualizador próprio assinado + assinatura do Windows |

Regra geral em qualquer caminho: nunca guardar segredo no cliente (chave de TURN, token de API); o servidor de credenciais é um
Worker. Nada de segredo em commit, log ou PR.

## 4. Arquiteturas candidatas

Convenções: **anfitrião** é quem cria a sala (roda a partida num Web Worker); **convidado** entra pelo link ou pelo código.

### A. Servidor local + UPnP ou port forward (o que existe hoje)

- **Conexão:** o app embute Node + Caddy e escuta em `:3000`. Abre a porta no roteador por UPnP (`arenaUpnp`) e descobre o IP
  (`arenaAutoPublicUrl`). O convidado abre `http://<IP>:3000/?arena=CODIGO`.
- **O wizard faria:** achar a interface certa e o roteador (SSDP por interface), pedir o mapeamento, conferir o IP WAN contra o
  IP público (detectar CGNAT), criar a regra de firewall (precisa de administrador, UAC) e testar de fora (precisa de um serviço
  externo que abra a porta).
- **Custo:** zero.
- **Segurança:** a pior da lista (seção 3.6).
- **Pontos negativos:** não funciona atrás de CGNAT ou NAT duplo; depende do modelo do roteador; o IP muda e a abertura expira
  (o app renova, mas o convidado precisa do endereço novo); sem HTTPS; o convidado digita um IP; expõe a casa; o app vira
  servidor (precisa de administrador para firewall, atualização de Node e Caddy); uma queda do roteador derruba tudo.
- **Dependências externas:** serviços de "qual é meu IP" (ipify etc.), STUN do Google.
- **Se o serviço externo cair:** cai o IP automático (o app mantém o último). STUN fora: conexão direta em rede simples ainda
  funciona.

### B. Servidor local + túnel (cloudflared quick tunnel ou Tailscale Funnel)

- **Conexão:** o app embute o servidor (como A, mas só em loopback) e um túnel que dá uma URL HTTPS pública. O convidado abre
  `https://<nome>.trycloudflare.com/?arena=CODIGO`. O jogo continua P2P por WebRTC.
- **O wizard faria:** baixar ou embutir `cloudflared`, iniciar o túnel, ler a URL e montar o convite. No Funnel: habilitar HTTPS
  e Funnel na conta Tailscale e rodar `tailscale funnel 3000` (o Funnel só escuta nas portas 443, 8443 e 10000 e tem limite de
  banda não configurável).
- **Custo:** zero no quick tunnel. Funnel: conta Tailscale (plano Personal grátis até 6 usuários; conferir se inclui Funnel).
- **Segurança:** sem porta aberta em casa. Quick tunnel: qualquer pessoa com a URL entra (a URL muda a cada execução; há
  `--allowed-mail` para OTP por e-mail).
- **Pontos negativos:** quick tunnel é "para teste e desenvolvimento" e **sem garantia de uptime**; a URL muda sempre; limite de
  200 requisições simultâneas; não suporta SSE. Tailscale exige conta do anfitrião. Um binário a mais para assinar e atualizar.
  Continua dependendo do servidor local rodando (CPU e porta local).
- **Dependências externas:** Cloudflare (ou Tailscale), STUN.
- **Se cair:** ninguém novo entra; quem já está jogando continua (o jogo é P2P). Sem o tunnel, o anfitrião precisa de outro
  caminho.

### C. VPN de jogo (Tailscale, ZeroTier, Radmin VPN, Hamachi)

- **Conexão:** todos entram na mesma rede virtual. O convidado abre `http://100.x.y.z:3000` (ou o nome MagicDNS) do anfitrião.
- **O wizard faria:** detectar se o cliente do VPN está instalado e ativo, achar o IP virtual e montar o convite. Instalar o VPN é
  com o usuário.
- **Custo:** zero nos planos pequenos (Tailscale Personal: até 6 usuários e dispositivos ilimitados; Radmin grátis; Hamachi grátis
  até 5 por rede; ZeroTier com limite de dispositivos, conferir).
- **Segurança:** boa: sem porta pública e rede cifrada.
- **Pontos negativos:** **cada convidado instala e configura o VPN** e aceita um convite de conta: contradiz "funciona igual para
  qualquer um que abra o executável". Limites de usuários. Radmin é só Windows e fechado. Alguns VPNs relayam por servidores
  deles quando não fura o NAT (Hamachi), e o ping sobe. O Tailscale **já está instalado e rodando nesta máquina**, o que ajuda só o
  anfitrião atual.
- **Dependências externas:** o serviço do VPN (controle e relay).
- **Se cair:** conexões já estabelecidas seguem; ninguém novo entra.

### D. Sem servidor próprio: sinalização pública (Trystero ou similar) + STUN/TURN

- **Conexão:** o cliente é um site estático em HTTPS (GitHub Pages ou Cloudflare Pages). O anfitrião entra numa "sala" no
  Trystero (Nostr/MQTT/BitTorrent) com uma senha; o link de convite leva o nome da sala e a senha. A oferta e a resposta passam
  cifradas pelos relays públicos e o jogo segue por RTCDataChannel como hoje.
- **O wizard faria:** testar STUN (e TURN, se houver), mostrar o tipo de NAT (direto, precisa de relay) e gerar o convite.
  Sem porta, sem firewall, sem UPnP.
- **Custo:** zero (hospedagem estática grátis; relays públicos grátis). TURN opcional.
- **Segurança:** sem superfície em casa; a oferta é cifrada pela senha; identidades verificadas contra o fingerprint DTLS.
- **Pontos negativos:** depende de relays que ninguém garante, nem o projeto controla (houve relay que caiu pelo volume de
  mensagens do próprio Trystero); sem rate limit nosso; difícil depurar quando um relay recusa; biblioteca nova (peso no
  bundle, uma API a mais) e um adaptador para o protocolo atual (`host`, `join`, `signal`, `peer`, `peerLeft`, `hostLeft`);
  a página precisa ser HTTPS (por `crypto.subtle`).
- **Dependências externas:** relays públicos, hospedagem estática, STUN.
- **Se cair:** se todos os relays escolhidos falharem, não se cria nem se entra em sala; partidas em andamento continuam.
  Mitigação: mais de uma estratégia (Nostr e MQTT) e o plano de colar a oferta à mão.

### E. Sinalização própria mínima na nuvem grátis + app local

- **Conexão:** o cliente estático em HTTPS (Cloudflare Pages ou GitHub Pages) e **um Worker com Durable Objects** que faz o que
  `server/src/arenaSignal.ts` faz hoje (sala, `host`, `join`, `signal`, `peer`, `peerLeft`, `hostLeft`), com código maior e
  segredo no link. Opcionalmente o mesmo Worker entrega credenciais TURN curtas do Cloudflare.
- **O wizard faria:** nada de firewall nem UPnP. Teste de conexão (STUN e TURN) e mostrar "pronto, convite copiado". Ao abrir, o
  app já cria a sala e mostra o convite com o botão de copiar.
- **Custo:** zero nas faixas grátis (Workers grátis: 100 mil requisições por dia; DO no plano grátis; TURN: 1.000 GB por mês
  grátis). Domínio próprio é opcional (`*.workers.dev` e `*.pages.dev` bastam).
- **Segurança:** a melhor sem VPN: nenhuma porta aberta em casa, HTTPS, regras de rate limit e de tamanho nossas, segredo do
  TURN só no Worker.
- **Pontos negativos:** o projeto passa a **operar** um serviço (conta Cloudflare, chaves, deploy); precisa de um dono da conta;
  os limites grátis podem mudar; o Worker é um ponto único (se a conta for suspensa, cai); um código de servidor a mais para
  manter e testar; o IP do anfitrião ainda vai aos convidados (a menos que se use TURN só-relay, que gasta banda).
- **Dependências externas:** Cloudflare (Pages, Workers, TURN), STUN.
- **Se cair:** não se cria nem se entra em sala; partidas em andamento continuam (P2P). Mitigação: o mesmo código de sinalização
  roda no Node do repositório (`arenaSignal.ts`) e o cliente aceita uma segunda opção (opção D ou o servidor local).

### F. O que mais a pesquisa sugeriu

**F1. E com casca de app em duas etapas (recomendada junto com E).**

- PWA primeiro (Edge ou Chrome, "Instalar app"): janela própria e ícone, sem executável, sem SmartScreen, atualiza sozinho.
  Parâmetro `?autohost=1`: cria a sala ao abrir.
- Depois, se o usuário exigir um `.exe` com duplo clique: Tauri 2 (WebView2) carregando o **mesmo** cliente do site, com assinatura
  (SignPath ou outra) e atualizador. A casca não tem permissão nativa nenhuma que o site possa usar.
- **Pontos negativos:** a casca Tauri exige Rust, CI de assinatura e uma chave do atualizador; o WebView2 pode faltar em
  Windows 10 antigo (o instalador de bootstrap resolve); o PWA não é "um executável portátil".

**F2. Convidado sem nada (já decorre de D e E).** O convidado abre o link no navegador. O `.exe` só existe para quem hospeda.

**F3. Cliente estático sem nenhum servidor nosso, com sinalização manual (último recurso).** O anfitrião cola a resposta do
convidado. Serve de plano C dentro da própria interface, sem dependência externa.

**F4. Tailscale Funnel só como túnel de dev.** Não serve como padrão (limite de banda não configurável, conta exigida).

**F5. coturn próprio.** Só se o TURN grátis acabar ou precisar de controle total: uma VPS barata com `coturn` e credenciais HMAC
geradas pelo Worker. Nesse caso o Worker continua igual; troca-se só a lista ICE.

## 5. Tabela comparativa

Notas: as colunas "Esforço" e "Risco" são estimativas minhas. "Funciona em CGNAT" vale para a **conexão do anfitrião**.

| | A. Local + UPnP | B. Túnel | C. VPN | D. Trystero | E. Sinalização própria | F1. E + casca |
|---|---|---|---|---|---|---|
| Convidado precisa instalar algo | não | não | **sim** (VPN + conta) | não | não | não |
| Anfitrião abre porta | **sim** | não | não | não | não | não |
| Funciona em CGNAT | **não** | sim (o túnel é de saída) | sim | sim (STUN, e TURN se precisar) | sim (STUN, e TURN se precisar) | sim |
| Precisa de administrador / firewall | sim | não (só saída) | instalar o VPN | não | não | não (instalar o app: não) |
| HTTPS para o convidado | não | sim | não precisa | sim | sim | sim |
| Custo esperado | 0 | 0 | 0 (limites de usuários) | 0 | 0 (faixas grátis) | 0, mais assinatura se houver |
| Superfície exposta em casa | alta | baixa | muito baixa | nenhuma | nenhuma | nenhuma |
| Endereço do convite | `http://IP:3000/?arena=XXXXX` (IP muda) | `https://aleatorio.trycloudflare.com/...` (muda a cada vez) | `http://100.x.y.z:3000` | `https://site/#sala+senha` | `https://site/?arena=CODIGO#segredo` | igual a E |
| Depende de | roteador, serviços de IP | Cloudflare/Tailscale | serviço do VPN | relays públicos | conta Cloudflare do projeto | idem E, mais assinatura |
| Se o serviço cair | só o IP automático | ninguém novo entra | ninguém novo entra | sem sala nova | sem sala nova | sem sala nova |
| Pontos fracos principais | CGNAT, UPnP, IP muda, exposição | URL muda, sem garantia | todo mundo instala | relays sem garantia | o projeto opera o serviço | + assinatura de código |
| Esforço de implementar | P (conserto do SSDP) | M | P (só documentar) | M | M | G (casca e assinatura) |
| Risco técnico | médio | médio | baixo | médio | baixo | médio |

Legenda do esforço: P pequeno (um PR), M médio (2 a 4 PRs pequenos), G grande (vários PRs e infra).

## 6. Recomendação

**Caminho principal: E + F1 (sinalização própria no Cloudflare, cliente estático, casca de app em duas etapas).**

Motivos, em ordem de peso:

1. É o único que atende ao pedido "funciona igual para qualquer um" sem pedir nada ao convidado e sem depender de roteador, CGNAT,
   UPnP ou firewall. O jogo já é P2P; só falta tirar a página e a sinalização da casa de quem hospeda.
2. A superfície de ataque em casa vira zero (nenhuma porta aberta) e o convite é HTTPS.
3. O custo esperado é zero nas faixas grátis, e o TURN fica atrás de um Worker, sem segredo no cliente.
4. O protocolo de sinalização é pequeno (`arenaSignal.ts`), então o porte é de baixo risco e dá para manter o mesmo código no
   Node para quem quiser hospedar sozinho.

**Plano B: D (Trystero) por trás da mesma interface de sinalização**, selecionável por parâmetro. Ele não precisa de conta nem de
servidor do projeto, então cobre o caso "a conta Cloudflare sumiu ou o usuário não quer ser dono de um serviço". Por baixo, sempre
existe o servidor local atual (A, com o SSDP consertado), para quem hospeda sozinho ou na LAN.

**Não recomendado como padrão:** B (URL muda, sem garantia) e C (o convidado instala algo).

### 6.1 Fatias de entrega (PRs pequenos, nessa ordem)

Cada fatia é um PR para `dev`, com teste e sem depender da próxima. As fatias 1, 2 e 3 não dependem de nenhuma decisão.

| # | PR | O que entrega | Verificação |
|---|---|---|---|
| 1 | `fix (api): send the UPnP discovery from every network interface` | O SSDP por interface (seção 2.4). Conserta A para todos. | Teste com roteador falso; teste manual nesta máquina (Ethernet + adaptadores virtuais) |
| 2 | `refactor (arena): extract a signaling transport interface` | `SignalTransport` com a implementação WebSocket atual; nenhuma mudança de comportamento | Teste ponta a ponta (duas páginas) igual ao de hoje |
| 3 | `feat (arena): measure and show the connection path and fail reason` | Já existe parte (`arenaNetStats`); mostrar no lobby "direto / relay / falhou" e o motivo, para medir a necessidade de TURN | Teste com Playwright |
| 4 | `feat (signal): Cloudflare Worker with a Durable Object per room` | O protocolo atual portado, código maior, segredo no link, token do anfitrião, rate limit, tamanho máximo; pasta nova (por exemplo `deploy/signal-worker/`) | Teste local com o runtime do Workers; teste de protocolo compartilhado com `arenaSignal.ts` |
| 5 | `feat (client): static build and hosted deploy` | Build do cliente que funciona sem `/api` (hoje chama `/api/site_info`), deploy por CI em hospedagem estática, URL de sinalização por configuração | Teste ponta a ponta contra o Worker local |
| 6 | `feat (arena): invite link with a secret and a version check` | Link `https://site/?arena=CODIGO#segredo`, código criado com `crypto.getRandomValues`, comparação de versão no `hello` | Testes de unidade e ponta a ponta |
| 7 | `feat (arena): TURN credentials from the Worker` | `/turn-credentials` com rate limit; o cliente pede, cai no STUN se falhar; "modo só relay" opcional | Teste com o Worker falso; medir um caso real em relay |
| 8 | `feat (app): installable PWA with auto-host` | Manifesto, service worker mínimo, `?autohost=1`, botão de copiar o convite, tela "pronto para receber" | Teste manual no Edge; Lighthouse |
| 9 | `feat (app): Tauri shell, updater and signing` | Casca assinada que abre o mesmo site (só se o usuário quiser o `.exe`) | Instalação limpa em outra máquina, SmartScreen, Smart App Control |
| 10 | `feat (signal): Trystero adapter as plan B` | Adaptador carregado sob demanda, escolhido por parâmetro | Teste com relay local |
| 11 | `docs (decisions): 0012 ...` | A nota de decisão, depois da resposta do usuário (e o `ROADMAP.md`) | Revisão |

O "wizard" do pedido vira, nessa recomendação, uma tela de **diagnóstico de conexão** (fatias 3 e 7): ela testa STUN/TURN, diz se
a conexão direta é provável e mostra o que fazer, e **não mexe em firewall nem roteador**. O wizard de firewall/UPnP só existe se
a opção A for mantida como modo avançado.

## 7. Decisões para o usuário

Nada abaixo está decidido. A coluna "Recomendo" é só a sugestão.

| # | Decisão | Opções | Recomendo | Por quê |
|---|---|---|---|---|
| 1 | Caminho principal | A (servidor local + UPnP) · B (túnel) · C (VPN) · D (Trystero) · **E (sinalização própria Cloudflare)** | **E**, com D como plano B | Sem porta aberta, sem pedir nada ao convidado, custo zero |
| 2 | Quem é o dono da conta Cloudflare do projeto | Conta de uma das duas pessoas · conta nova do projeto | Conta nova do projeto, com as duas pessoas como admins | O serviço não pode sumir se um dos dois sair |
| 3 | Aceitar que o projeto opere um serviço (Worker) | Sim · Não (ficar só em D, sem servidor) | Sim | É pequeno e tem fallback |
| 4 | Forma do app | Só PWA · PWA e depois Tauri · Tauri direto · Electron · Node SEA + navegador | **PWA e depois Tauri se pedirem o `.exe`** | PWA custa quase nada e não tem SmartScreen |
| 5 | O convidado precisa do `.exe`? | Não, abre o link no navegador · Sim | Não | Menos fricção; o `.exe` fica só para quem hospeda |
| 6 | Assinatura de código (só se houver `.exe`) | Não assinar · SignPath Foundation (grátis, só código aberto) · Azure Artifact Signing (cerca de US$ 9,99 por mês, elegibilidade no Brasil a confirmar) · certificado OV pago | SignPath, se o projeto for aceito | Grátis e aceito pelo SmartScreen |
| 7 | TURN | Nenhum (só STUN) · Cloudflare TURN (grátis até 1.000 GB por mês) · Open Relay (20 GB grátis) · coturn próprio | Começar sem TURN, medir (fatia 3) e ligar o Cloudflare se aparecer falha real | Evita conta e segredo antes de precisar |
| 8 | Privacidade do IP | Aceitar que anfitrião e convidados vejam o IP um do outro (padrão P2P) · oferecer "modo só relay" (esconde o IP e gasta banda do TURN) | Aceitar por padrão, com o modo só relay opcional | Padrão de qualquer jogo P2P; o relay custa banda |
| 9 | O que fazer com o servidor local atual (A) | Manter como "avançado" · remover do fluxo do app · remover do projeto | Manter como avançado e consertar o SSDP | Outras pessoas hospedam servidor dedicado |
| 10 | Conserto do SSDP agora (fatia 1) | Fazer já, independente do resto · esperar a decisão 1 | Fazer já | É um defeito real e barato, vale para A |
| 11 | Onde hospedar o cliente estático | GitHub Pages · Cloudflare Pages | Cloudflare Pages | Um provedor só (Workers, TURN e site), implantação por CI |
| 12 | Domínio próprio | Não, usar `*.pages.dev` e `*.workers.dev` · Sim | Não por enquanto | Zero custo; o convite continua curto o bastante |
| 13 | Código do convite | Manter 5 letras · aumentar e pôr segredo no link | Aumentar e pôr segredo no link | 5 letras são só 33,5 milhões de combinações e usam `Math.random` |
| 14 | Plano C manual (copiar e colar a oferta) | Fazer · não fazer | Não fazer agora | UX ruim; só se D e E falharem na prática |

## 8. O que não foi verificado

- O IP WAN do roteador e os mapeamentos atuais (consulta SOAP bloqueada pela política da sessão). Logo, **CGNAT não está
  descartado**: só sei que o IP público (179.181.68.250) não está na faixa 100.64.0.0/10.
- Qual interface exata recebeu o multicast sem `bind`. Provado: escolher a Ethernet resolve, em PowerShell e em Node.
- Se a porta do `LOCATION` muda após reiniciar o roteador (não reiniciei).
- Se o handshake atual compara versões do cliente; se o cliente funciona sem `/api` (precisa de um spike).
- WebRTC dentro do WebView2 (Tauri) e o diálogo do firewall para ele: não testei.
- Limites e preços atuais de Cloudflare Workers/DO com WebSocket, Tailscale (Funnel no plano grátis), ZeroTier, Twilio e VPS:
  só conferi o que está na seção 9; o resto está marcado como "não verificado".
- Elegibilidade do SignPath e do Azure Artifact Signing para este projeto e para pessoa física no Brasil.
- Proporção real de conexões que precisam de TURN com os amigos e com 4G brasileiro.
- Roteadores Vivo (Askey, Mitrastar): suporte a NAT-PMP, PCP e UPnP v2.
- Nenhum código foi alterado, então não há teste novo a rodar. O CI do PR roda lint, typecheck e testes que não olham este
  documento; a revisão do texto é humana.

## 9. Fontes

Consultadas em 2026-12-15. Algumas são blogs de terceiros (marcadas); prefira a documentação oficial quando houver.

Jogos e redes virtuais

- [Steamworks: Steam Networking e Steam Datagram Relay](https://partner.steamgames.com/doc/features/multiplayer/networking)
- [Valve Source-1-Games #5387: SDR não vale para L4D2 dedicado local](https://github.com/ValveSoftware/Source-1-Games/issues/5387)
- [Valve Source-1-Games #4164: matchmaking quebrado em servidores locais do L4D2](https://github.com/ValveSoftware/Source-1-Games/issues/4164)
- [e4mc: túnel reverso para Minecraft (Modrinth)](https://modrinth.com/mod/e4mc)
- [Terraria Wiki: montar um servidor (porta 7777, `-noupnp`)](https://terraria.wiki.gg/wiki/Guide:Setting_up_a_Terraria_server)
- [Valheim: crossplay com relay PlayFab (guia de terceiros)](https://gamesomg.com/valheim-dedicated-server-setup/)
- [Impostor: servidor privado de Among Us](https://github.com/Impostor/Impostor/blob/master/docs/Running-the-server.md)
- [Factorio: porta UDP 34197 (guia de terceiros)](https://natchecker.com/blog/factorio-port-forwarding)
- [Parsec: requisitos de conectividade (STUN, CGNAT)](https://support.parsec.app/hc/en-us/articles/32381460716180-Parsec-Connectivity-Requirements)
- [Parsec: componentes e sequência de conexão (UPnP por padrão)](https://support.parsec.app/hc/en-us/articles/32361410290324-Components-and-Connection-Sequence)
- [Tailscale: preços](https://tailscale.com/pricing)
- [Alternativas ao Hamachi (terceiros): limites de Hamachi, Radmin e ZeroTier](https://thehightechsociety.com/hamachi-vpn-alternatives/)
- [Comparação de camadas grátis de VPN (terceiros)](https://freetier.co/articles/free-tunnel-mesh-vpn-tiers-2026)

Sinalização, TURN e túneis

- [Trystero (README): estratégias, cifragem da oferta, identidades](https://github.com/dmotz/trystero)
- [Trystero issue 187: relays do Nostr (cerca de 48, redundância 5)](https://github.com/dmotz/trystero/issues/187)
- [Trystero issue 192: um relay Nostr caiu com o volume de eventos](https://github.com/dmotz/trystero/issues/192)
- [Cloudflare Realtime TURN: preço e FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
- [Cloudflare Realtime TURN: gerar credenciais](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
- [Cloudflare Durable Objects: limites](https://developers.cloudflare.com/durable-objects/platform/limits)
- [Cloudflare Workers: preços (plano grátis e pago)](https://developers.cloudflare.com/workers/platform/pricing/)
- [Cloudflare Quick Tunnels: limitações](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
- [Tailscale Funnel: requisitos e limites](https://tailscale.com/kb/1223/funnel)
- [Open Relay (Metered): TURN grátis, 20 GB por mês](https://www.metered.ca/tools/openrelay/)

UPnP, NAT-PMP, PCP, CGNAT

- [MiniUPnP: IGD, NAT-PMP, PCP e avisos de segurança](https://miniupnp.tuxfamily.org/)
- [RFC 6886: NAT-PMP](https://www.rfc-editor.org/info/rfc6886/)
- [Port Control Protocol (RFC 6887), Wikipedia](https://en.wikipedia.org/wiki/Port_Control_Protocol)
- [CallStranger, CVE-2020-12695 (Tenable)](https://ar.tenable.com/blog/cve-2020-12695-callstranger-vulnerability-in-universal-plug-and-play-upnp-puts-billions-of)
- [CallStranger (Red Hat): mitigação](https://www.redhat.com/security/data/cve/CVE-2020-12695.html)
- [Multicast sai pela rota de menor métrica (Stack Overflow)](https://stackoverflow.com/questions/71636874/send-udp-datagrams-to-multiple-interfaces-with-multicast-address)
- [CGNAT no Brasil: como saber e o que fazer (terceiros)](https://natchecker.com/pt/blog/what-is-cgnat)
- [Sair de CGNAT no Brasil (terceiros)](https://www.ssdnodes.com/learn/lang/pt/leaving-cgnat-in-brazil-public-ip-or-ipv6)

Empacotamento e assinatura

- [Tauri: assinatura no Windows e Smart App Control](https://v2.tauri.app/distribute/sign/windows/)
- [Tauri: tamanho do binário](https://v2.tauri.app/concept/size/)
- [Microsoft: distribuir o WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)
- [Node.js: executáveis únicos (SEA)](https://nodejs.org/api/single-executable-applications.html)
- [Electron x Tauri (terceiros)](https://dev.to/huzaifa207/electron-vs-tauri-how-to-choose-for-your-next-desktop-app-392e)
- [Microsoft: opções de assinatura de código para Windows](https://learn.microsoft.com/el-gr/windows/apps/package-and-deploy/code-signing-options)
- [Azure Artifact Signing: preços](https://learn.microsoft.com/uk-ua/azure/artifact-signing/how-to-change-sku)
- [SignPath Foundation](https://signpath.org/)

Código do repositório lido: `ARENA.md`, `HOSTING.md`, `docs/decisions/0006-home-hosting.md`, `server/src/api/upnp.ts`,
`server/src/api/publicUrl.ts`, `server/src/arenaSignal.ts`, `client/src/arena/arenaConnections.ts`,
`client/src/arena/arenaSession.ts` e `Caddyfile`.
