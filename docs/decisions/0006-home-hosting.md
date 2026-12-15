# 0006. IP público automático e renovação do UPnP para hospedar em casa

- Data: 2026-12-15 (itens do backlog técnico do `ROADMAP.md`)
- Situação: aceita

## Contexto

Quem hospeda em casa tinha duas tarefas manuais. Quando o IP público muda, era preciso editar
`arenaPublicUrl` e reiniciar a API. A porta aberta no roteador por UPnP expira (12 h) e precisava ser
aberta de novo. O repositório não tinha código de UPnP: a abertura era feita fora dele.

## Decisão

- `arenaPublicUrl` continua valendo e vence quando está preenchido.
- `arenaAutoPublicUrl.enabled` (padrão desligado) liga a descoberta. A API consulta o IP a cada 5 min:
  primeiro o roteador (`GetExternalIPAddress`, só com `arenaUpnp` ligado), depois serviços de texto
  (`api.ipify.org`, `checkip.amazonaws.com`, `ipv4.icanhazip.com`), cada um com limite de 3 s. Só
  aceita IP público (nada de rede privada, CGNAT ou loopback). Se tudo falhar, vale o último endereço.
- `arenaUpnp.enabled` (padrão desligado) faz a API abrir uma porta TCP (`externalPort`, 3000) no
  roteador, renovar na metade do prazo (12 h), tentar de novo em 1 min se falhar e remover ao
  encerrar (SIGINT/SIGTERM). Se o roteador só aceita mapeamento permanente, pede sem prazo.
- O cliente UPnP é próprio e mínimo (`server/src/api/upnp.ts`, SSDP + SOAP): sem dependência nova.
  Só fala com um roteador da rede local e recusa uma descrição que aponte para outro host.
- O link de convite não muda no navegador: ele lê o endereço de `/api/site_info` quando a página carrega.

## Consequências

- Nada muda para quem não liga as opções.
- Trocou o IP: o link novo vale para quem carregar a página depois; a página já aberta precisa recarregar.
- O UPnP real depende do roteador. Os testes usam um roteador falso em 127.0.0.1.
