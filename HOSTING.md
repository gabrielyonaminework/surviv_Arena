# Hosting your own survev server
Looking to host your own survev server to mess around or play against friends? This is the place for you.

## Prerequisites
Before diving into the setup instructions, make sure you have the correct tools for the job. Hosting a dedicated survev server requires two things:
 * SSH access to a VPS (or some other form of dedicated hosting)
 * The ability to open ports on said machine

You can find cheap VPS hosts at [Ionos](https://www.ionos.com/), [A2 Hosting](https://www.a2hosting.com), or [Vultr](https://www.vultr.com/).

**NOTE:** I am not endorsing or recommending any of the following hosts, they are just a few I have found people to use.

If you accept the risk, you can host a dedicated server on your home network. However, you will need to [port forward](https://en.wikipedia.org/wiki/Port_forwarding) the necessary ports via your router for others to access your server. Do not do this unless you understand what you are doing. Previous Linux knowledge required.

## Setup
This tutorial is written assuming you are using [Ubuntu 20.04](https://ubuntu.com/). Follow accordingly based on the distribution you are using.

### Logging into the machine 
If you bought a VPS (or other form of hosting) from a hosting company, then these credentials should be accessible via their dashboard. Typically, they will consist of three things:
 * **IP:** The IP of your server.
 * **Username** The username (usually root), to log in with.
 * **Password:** The password to log in with.

Optionally, if your VPS provides SSH access on a different port, that will also be listed.

Open a terminal (Command Prompt for Windows) and write the following command:
```sh
ssh username@host
```
replacing username and host with your username and host.

If you have a custom SSH port (not 22), then use this instead:
```sh
ssh username@host -p port
```
additionally replacing port with the custom SSH port provided.

After writing this command, hit enter. You will be prompted for a password.

For security reasons, you cannot view your password as you type it. Type in the password, and hit enter.

If you see a notice notifying you of the machine you have just logged into, congratulations! You have successfully SSH'd into your server.

### Dependencies
[Survev](https://github.com/leia-uwu/survev.git) requires a few dependencies:
 * [Git](https://git-scm.com)
 * [NGINX](https://nginx.org)
 * [Node.js](https://nodejs.org)
 * [pnpm](https://pnpm.io)
 * [PostgreSQL](https://www.postgresql.org)

If you are logged in as root, start by making sure sudo is installed:
```sh
apt -y install sudo
```

Then install git and nginx with the following command.
```sh
sudo apt -y install git nginx
```

To install Node.js, install the appropriate package from your distro, or for Ubuntu:
```sh
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - &&\
sudo apt-get install -y nodejs
```

And finally, install pnpm:
```sh
npm i -g pnpm
```

### Database support (optional)

IF you want to have accounts, leaderboards and IP bans, you will have to install and set-up PostgreSQL database

```sh
sudo apt install -y postgresql
sudo systemctl enable --now postgresql
sudo -u postgres createuser survev
sudo -u postgres createdb survev -O survev
```


### Building source
Next, move into `/opt`, clone the repository and traverse into it:
```sh
cd /opt
git clone https://github.com/leia-uwu/survev.git
cd survev
```

Run the initial setup script, this will prompt questions and generate a `survev-config.hjson` file.
If you want to view the config documentation look at configType.ts file

```sh
pnpm survev-setup
```

Build the client & server:
```sh
pnpm build
```

### Setting up NGINX
We will now setup NGINX to serve the client and API server.
If you are only hosting a game server you can skip this.

Make sure the build directory has the proper permissions:
```sh
sudo chown -R www-data:www-data /opt/survev/client/dist
```

First, remove the default file:
```sh
sudo unlink /etc/nginx/sites-enabled/default
sudo rm /etc/nginx/sites-available/default
```

Create a new file:
```sh
nano /etc/nginx/sites-available/survev.conf
```

And populate it with the following content:
```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;

    server_name _;

    # Static files cache
    location ~* \.(js|css|jpg|jpeg|png|gif|js|css|ico|svg)$ {
        expires 1y;
        etag off;
        if_modified_since off;
        add_header Cache-Control "public, no-transform";
        root /opt/survev/client/dist;
    }

    location ~* \.(html)$ {
        etag on;
        add_header Cache-Control "no-cache";
        root /opt/survev/client/dist;
    }

    # Client build
    location / {
        root /opt/survev/client/dist;
    }

    # API server
    location /api {
        proxy_http_version 1.1;

        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Host $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Host $http_host;

        proxy_pass "http://127.0.0.1:8000";
    }

    location /private {
        proxy_http_version 1.1;

        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Host $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Host $http_host;

        proxy_pass "http://127.0.0.1:8000";
    }

    # Team WebSocket server
    location /team_v2 {
        proxy_http_version 1.1;

        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Host $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Host $http_host;

        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";

        proxy_pass "http://127.0.0.1:8000";
        proxy_redirect off;
    }
}
```

Save the file using `Ctrl + X`, and press `Y` to confirm the file name.

To enable the configuration:
```sh
sudo ln -s /etc/nginx/sites-available/survev.conf /etc/nginx/sites-enabled/survev.conf
sudo systemctl restart nginx
```

### Running the game and API server

Next, we will create systemd unit files for the Game and API server.
which will ensure our application starts at boot and won't terminate if we end our SSH session:
If you are only hosting a game server, skip the API server part.

```sh
sudo nano /etc/systemd/system/survev-game.service
```

And populate it with the following content:
```ini
[Unit]
Description=survev dedicated game server.

[Service]
Type=simple
WorkingDirectory=/opt/survev/server
ExecStart=/usr/bin/pnpm start:game
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Save the file using `Ctrl + X`, and press `Y` to confirm the file name.

Enable the unit:
```sh
sudo systemctl enable --now survev-game
```

Now do the same for the API server if applicable:

```sh
sudo nano /etc/systemd/system/survev-api.service
```

And populate it with the following content:
```ini
[Unit]
Description=survev dedicated API server.

[Service]
Type=simple
WorkingDirectory=/opt/survev/server
ExecStart=/usr/bin/pnpm start:api
Restart=on-failure

[Install]
WantedBy=multi-user.target
```
Save the file using `Ctrl + X`, and press `Y` to confirm the file name.

Enable the unit:
```sh
sudo systemctl enable --now survev-api
```

If you've done everything correctly, you should be able to access the server at `http://youriphere` (ex: `http://1.1.1.1`).

### Hosting the arena at home (optional)

Friends can join an arena room hosted on your home connection through `http://<your public ip>:3000`
(the port served by `Caddyfile`, forwarded on your router). The invite link is `http://<your public ip>:3000/?arena=<ROOMCODE>#s=<SECRET>`:
the room code has 8 characters, and the secret after the `#` is made in the host's browser and never sent to a
server (the signaling only gets a hash of it), so a guest who knows only the room code is refused. Copy the whole
link from the lobby. Two optional settings in
`survev-config.hjson` take away the two chores of a home connection. Both are off by default.

**The public IP changes.** The arena invite link uses `arenaPublicUrl`. Instead of editing it by hand and
restarting the API, turn on the automatic mode:

```hjson
{
    arenaAutoPublicUrl: {
        enabled: true
        // port friends connect to, default 3000
        port: 3000
    }
}
```

The API looks up its public IP every 5 minutes (`intervalSeconds`) and uses the new address in the invite
link without a restart. The lookup asks the router (when `arenaUpnp` is on), then the plain text
services in `services` (default: `api.ipify.org`, `checkip.amazonaws.com`, `ipv4.icanhazip.com`), each
with a `timeoutMs` limit of 3 s. If every source fails, the last address is kept and the API keeps working.
If `arenaPublicUrl` is set, it always wins and nothing is looked up. The browser reads the address when the
page loads, so reload the page after an IP change.

**The UPnP port mapping expires.** Routers drop a UPnP port mapping after its lease (often 12 h). To let
the API open and renew the port by itself:

```hjson
{
    arenaUpnp: {
        enabled: true
        externalPort: 3000   // port opened on the router (TCP)
        internalPort: 3000   // port of the web server on this machine
    }
}
```

The API asks the router for a 12 h lease (`leaseSeconds`), renews it every 6 h, retries after 1 minute if the
router does not answer, and removes the mapping when you stop the API with Ctrl+C or SIGTERM. It maps only
`externalPort` over TCP to this machine and never changes other mappings. If the router already has that
port mapped to another machine, it refuses and the API logs a warning. If you opened the port by hand on the
router, leave `arenaUpnp` off. The search for the router goes out of every local network adapter (VPN and virtual adapters included), so it needs no help in most cases. If discovery still fails, set `gatewayUrl` to the
router description address, for example `http://192.168.0.1:5000/rootDesc.xml`.

UPnP needs to be enabled on the router, and a router behind CGNAT (a shared provider address) cannot be
reached from the internet either way.

### Signaling on Cloudflare (optional)

The arena game itself always runs peer to peer. What the host and the guests need from a server is only the
signaling (room codes and the WebRTC offers and answers), plus the page. `workers/signal` is that signaling as a
Cloudflare Worker with one Durable Object per room: nobody has to open a port on a router, and the guest only
needs the link. It speaks the same protocol as `server/src/arenaSignal.ts`, so the local server above still
works and stays the default. Design and reasons: `docs/design/networking.md` (path E).

The client picks the transport with the query of the page (the invite link carries it, so a guest follows the
host):

| Query | Transport |
|---|---|
| nothing, or `?signal=http` | the local server (`/arena_signal`) |
| `?signal=worker&signalUrl=wss://<worker>/signal` | the Worker |
| `?signal=trystero` | [Trystero](https://github.com/dmotz/trystero) over the public Nostr relays (plan B, no server of ours) |
| `?signal=trystero&signalUrl=ws://<host>:<port>` | Trystero over a relay of your own (`@trystero-p2p/ws-relay`) |

Trystero needs no account and no server of the project, but it depends on public relays that nobody guarantees, and
it opens one extra WebRTC link between the peers of a room for the handshakes. The room is protected by the secret
of the invite link (it is the room password, so a wrong or missing secret ends as "Room not found" after 20 s). To
try it with a relay on this computer, run the one that ships with the library (Node 22 or newer, `ws` installed):

```js
import { createWsRelayServer } from "@trystero-p2p/ws-relay/server";
const relay = createWsRelayServer({ port: 9601, host: "127.0.0.1" });
await relay.ready;
```

and open `http://127.0.0.1:3000/?signal=trystero&signalUrl=ws%3A%2F%2F127.0.0.1%3A9601`.

**Try it on this computer (no Cloudflare account, no login).** Wrangler runs the Worker locally on port 8787:

```sh
pnpm install
pnpm -C workers/signal dev        # Worker at ws://127.0.0.1:8787/signal
pnpm dev:api
pnpm dev:client
# open the client with the Worker, create a room and open the invite link in another tab
# http://127.0.0.1:3000/?signal=worker&signalUrl=ws%3A%2F%2F127.0.0.1%3A8787%2Fsignal
pnpm -C workers/signal test       # tests of the Worker, they run in the Workers runtime (Miniflare)
pnpm -C workers/signal typecheck
```

The local Worker only accepts pages from the origins in `ALLOWED_ORIGINS` of `workers/signal/wrangler.toml`
(`http://127.0.0.1:4500` and `http://localhost:4500` by default). Add the origin of your client there if it
runs on another port.

**Deploy it (needs the Cloudflare account of the project, nothing here runs without it).** `wrangler.toml` has
no account id and no secret on purpose.

1. Create the Cloudflare account of the project (the free plan is enough) and note the account id on the
   dashboard. Durable Objects on the free plan need SQLite classes, which `wrangler.toml` already uses.
2. Log in from this computer with `pnpm -C workers/signal exec wrangler login`. For CI, create an API token with
   the "Edit Cloudflare Workers" permission and give it to the job as `CLOUDFLARE_API_TOKEN`, with the account
   id as `CLOUDFLARE_ACCOUNT_ID`. Keep both out of the repository.
3. Put the origin of the hosted client in `ALLOWED_ORIGINS` (`wrangler.toml`), for example
   `https://surviv-arena.pages.dev`. A page from any other origin is refused.
4. Deploy: `pnpm -C workers/signal deploy`. Wrangler prints the address,
   `https://surviv-arena-signal.<account>.workers.dev`. Check `https://<that address>/health`, it answers `ok`.
5. Build the client for it, so the Worker becomes the default transport and invite links need no extra query:
   `VITE_ARENA_SIGNAL_URL=wss://surviv-arena-signal.<account>.workers.dev/signal pnpm -C client build`.
   Anyone can still add `?signal=http` to use the local server.

**Where it runs today** (Cloudflare account "YonaLente", free plan, no custom domain, no TURN):

| Part | Address |
|---|---|
| Game (Cloudflare Pages project `surviv-arena`) | https://surviv-arena.pages.dev |
| Signaling Worker `surviv-arena-signal` | https://surviv-arena-signal.yonalente.workers.dev (`/health`, `wss://.../signal`) |

The Pages build is made with `VITE_ARENA_SIGNAL_URL=wss://surviv-arena-signal.yonalente.workers.dev/signal`, so the
Worker is the default transport and an invite link is just `https://surviv-arena.pages.dev/?arena=CODE#secret`.
The Pages site has no Node server behind it: `/api/*` answers the page itself, so `site_info`, accounts and the
survev lobby do not work there, only the arena does (the client logs one harmless "Unexpected token '<'" error).

The first deploy was made by hand with `wrangler`. After that, `.github/workflows/deploy-cloudflare.yml` deploys the
Worker and the Pages site on every push to `master`. It needs two repository secrets (Settings > Secrets and
variables > Actions): `CLOUDFLARE_API_TOKEN` (an API token with "Edit Cloudflare Workers" and "Cloudflare Pages:
Edit", on that account) and `CLOUDFLARE_ACCOUNT_ID` (the account id, it is not a secret but the job reads it from
here so that it stays out of `wrangler.toml`). Without them the job skips with a warning. To deploy by hand:

```sh
pnpm -C workers/signal deploy
VITE_ARENA_SIGNAL_URL=wss://surviv-arena-signal.yonalente.workers.dev/signal pnpm -C client build
pnpm -C workers/signal exec wrangler pages deploy ../../client/dist --project-name surviv-arena --branch master
```

`ALLOWED_ORIGINS` is an exact match, so the preview addresses of Pages (`https://<hash>.surviv-arena.pages.dev`)
cannot reach the Worker; test a build locally or add its origin on purpose.

Limits worth knowing: a socket may send 200 messages a second and 16 kB each, an address may open 30 sockets and
create 10 rooms a minute, a socket that does not say `host` or `join` within 30 s is closed, and a room is
closed 6 hours after it was created. The free plan has a daily request quota, check the current numbers on the
Cloudflare pricing page before counting on it.

### Bot setup (optional)

Create a systemd unit file for the Bot

```sh
sudo nano /etc/systemd/system/survev-bot.service
```

populate it with

```sh
[Unit]
Description=survev bot.

[Service]
Type=simple
WorkingDirectory=/opt/survev/bot
ExecStart=/usr/bin/pnpm start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Save and enable the unit:

```sh
sudo systemctl enable --now survev-bot
```