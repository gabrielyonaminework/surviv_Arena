import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import type { SiteInfoRes } from "../../../shared/types/api.ts";
import { ArenaSignalServer } from "../arenaSignal.ts";
import { Config } from "../config.ts";
import { TeamMenu } from "../teamMenu.ts";
import { GIT_VERSION } from "../utils/gitRevision.ts";
import { defaultLogger, ServerLogger } from "../utils/logger.ts";
import type { FindGamePrivateBody, FindGamePrivateRes } from "../utils/types.ts";
import { PublicUrl } from "./publicUrl.ts";
import { UpnpClient, UpnpPortMapper } from "./upnp.ts";

class Region {
    data: (typeof Config)["regions"][string];
    playerCount = 0;

    lastUpdateTime = Date.now();

    constructor(readonly id: string) {
        this.data = Config.regions[this.id];
    }

    async fetch<Data extends object>(endPoint: string, body: object) {
        const url = `http${this.data.https ? "s" : ""}://${this.data.address}/${endPoint}`;

        try {
            const res = await fetch(url, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "survev-api-key": Config.secrets.SURVEV_API_KEY,
                },
                body: JSON.stringify(body),
            });

            if (res.ok) {
                return (await res.json()) as Data;
            }

            defaultLogger.warn(`Region ${this.id} returned status ${res.statusText}`);
        } catch (err) {
            defaultLogger.error(`Error fetching region ${this.id}`, err);
        }
    }

    async findGame(body: FindGamePrivateBody): Promise<FindGamePrivateRes> {
        const data = await this.fetch<FindGamePrivateRes>("api/find_game", body);
        if (!data) {
            return { error: "find_game_failed" };
        }
        return data;
    }
}

interface RegionData {
    playerCount: number;
}

export class ApiServer {
    readonly logger = new ServerLogger("Server");

    teamMenu = new TeamMenu(this);
    arenaSignal = new ArenaSignalServer();

    regions: Record<string, Region> = {};

    modes = [...Config.modes];
    clientTheme = Config.clientTheme;

    captchaEnabled = Config.captchaEnabled;

    /** home hosting: invite link address and router port, both off unless configured */
    publicUrl: PublicUrl;
    upnpMapper?: UpnpPortMapper;

    constructor() {
        for (const region in Config.regions) {
            this.regions[region] = new Region(region);
        }

        const { arenaUpnp: upnp, arenaAutoPublicUrl: auto } = Config;
        const upnpClient = upnp.enabled
            ? new UpnpClient({ timeoutMs: upnp.timeoutMs, gatewayUrl: upnp.gatewayUrl })
            : undefined;
        if (upnpClient) {
            this.upnpMapper = new UpnpPortMapper(upnpClient, {
                externalPort: upnp.externalPort,
                internalPort: upnp.internalPort,
                internalHost: upnp.internalHost,
                leaseSeconds: Math.max(120, upnp.leaseSeconds),
                description: "surviv_Arena",
            }, this.logger);
        }
        this.publicUrl = new PublicUrl({
            fixedUrl: Config.arenaPublicUrl,
            auto: { ...auto, intervalSeconds: Math.max(30, auto.intervalSeconds) },
            getRouterIp: upnpClient && (() => upnpClient.getExternalIp()),
        }, this.logger);
    }

    /** starts the background jobs of the home hosting (none when they are off) */
    startHosting() {
        this.upnpMapper?.start();
        this.publicUrl.start();
    }

    async stopHosting() {
        this.publicUrl.stop();
        await this.upnpMapper?.stop();
    }

    init(app: Hono, upgradeWebSocket: UpgradeWebSocket) {
        this.teamMenu.init(app, upgradeWebSocket);
        this.arenaSignal.init(app, upgradeWebSocket);
    }

    getSiteInfo(): SiteInfoRes {
        const data: SiteInfoRes = {
            modes: this.modes,
            pops: {},
            youtube: { name: "", link: "" },
            twitch: [],
            country: "US",
            gitRevision: GIT_VERSION,
            captchaEnabled: this.captchaEnabled,
            clientTheme: this.clientTheme,
            arenaPublicUrl: this.publicUrl.url,
        };

        for (const region in this.regions) {
            data.pops[region] = {
                playerCount: this.regions[region].playerCount,
                l10n: Config.regions[region].l10n,
            };
        }
        return data;
    }

    updateRegion(regionId: string, regionData: RegionData) {
        const region = this.regions[regionId];
        if (!region) {
            this.logger.warn("updateRegion: Invalid region", regionId);
            return;
        }
        region.playerCount = regionData.playerCount;
        region.lastUpdateTime = Date.now();
    }

    async findGame(body: FindGamePrivateBody): Promise<FindGamePrivateRes> {
        if (body.region in this.regions) {
            return await this.regions[body.region].findGame(body);
        }
        return { error: "invalid_region" };
    }
}

export const server = new ApiServer();
