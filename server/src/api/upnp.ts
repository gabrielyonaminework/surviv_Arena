import dgram from "node:dgram";
import { isIP } from "node:net";
import os from "node:os";

/**
 * Minimal UPnP IGD client (SSDP discovery + SOAP), only what the home hosting needs:
 * ask the router for its external IP and add, renew and remove one TCP port mapping.
 * No dependencies. It only ever talks to the gateway found on the local network.
 */

const SEARCH_TARGET = "urn:schemas-upnp-org:device:InternetGatewayDevice:1";
// preferred first
const WAN_SERVICES = [
    "urn:schemas-upnp-org:service:WANIPConnection:2",
    "urn:schemas-upnp-org:service:WANIPConnection:1",
    "urn:schemas-upnp-org:service:WANPPPConnection:1",
];
/** the router only accepts mappings without an expiry */
const ONLY_PERMANENT_LEASES = 725;

export class UpnpError extends Error {
    constructor(
        message: string,
        readonly code?: number,
    ) {
        super(message);
        this.name = "UpnpError";
    }
}

export interface UpnpOptions {
    /** limit for every network step (discovery, description, each SOAP call) */
    timeoutMs: number;
    /** skip SSDP and read the device description from this url (routers where multicast fails) */
    gatewayUrl?: string;
    /** SSDP target, only changed by tests */
    ssdpHost?: string;
    ssdpPort?: number;
    /** local addresses to send the search from, found automatically when unset (tests set it) */
    interfaces?: string[];
}

export interface PortMapping {
    externalPort: number;
    internalPort: number;
    /** LAN address of this machine, found automatically when unset */
    internalHost?: string;
    /** seconds, 0 means no expiry */
    leaseSeconds: number;
    description: string;
}

interface Gateway {
    controlUrl: string;
    serviceType: string;
}

/** loopback or LAN address, the only places a gateway may be */
function isLocalNetworkHost(host: string): boolean {
    if (isIP(host) === 4) {
        const [a, b] = host.split(".").map(Number);
        return a === 10
            || a === 127
            || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168)
            || (a === 169 && b === 254);
    }
    return false;
}

/** IPv4 addresses of the active LAN adapters (private ranges only, no loopback or link-local) */
export function localInterfaceAddresses(): string[] {
    const found = new Set<string>();
    for (const list of Object.values(os.networkInterfaces())) {
        for (const info of list ?? []) {
            if (
                info.family === "IPv4" && !info.internal && isLocalNetworkHost(info.address)
                && !info.address.startsWith("169.254.")
            ) {
                found.add(info.address);
            }
        }
    }
    return [...found];
}

function xmlEscape(value: string) {
    return value.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function xmlTag(xml: string, tag: string): string | undefined {
    return new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1].trim();
}

export class UpnpClient {
    private gateway?: Gateway;

    constructor(readonly options: UpnpOptions) {}

    /**
     * Sends the SSDP search once from every interface address and keeps the first answer. The
     * system picks one interface for multicast by route metric, and with virtual adapters (VPN, WSL,
     * Hyper-V) that is often not the one the router is on, so a single search finds nothing.
     */
    private discoverLocation(): Promise<string> {
        const host = this.options.ssdpHost ?? "239.255.255.250";
        const port = this.options.ssdpPort ?? 1900;
        const addresses = this.options.interfaces ?? localInterfaceAddresses();
        const search = [
            "M-SEARCH * HTTP/1.1",
            `HOST: ${host}:${port}`,
            "MAN: \"ssdp:discover\"",
            "MX: 2",
            `ST: ${SEARCH_TARGET}`,
            "",
            "",
        ].join("\r\n");
        return new Promise((resolve, reject) => {
            const sockets: dgram.Socket[] = [];
            // sockets that could not start (no address, bind or send error); all of them failing is an error
            let failed = 0;
            let lastError: Error | undefined;
            let done = false;
            const finish = (err?: Error, location?: string) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                for (const socket of sockets) socket.close();
                if (err) reject(err);
                else resolve(location!);
            };
            const timer = setTimeout(
                () => finish(new UpnpError("no UPnP gateway answered")),
                this.options.timeoutMs,
            );
            const fail = (err: Error) => {
                failed++;
                lastError = err;
                if (failed === addresses.length) finish(lastError);
            };
            if (!addresses.length) return finish(new UpnpError("no network interface to search from"));
            for (const address of addresses) {
                const socket = dgram.createSocket("udp4");
                sockets.push(socket);
                socket.on("error", fail);
                socket.on("message", (msg) => {
                    const location = /^location:\s*(\S+)/im.exec(msg.toString("utf8"))?.[1];
                    if (location) finish(undefined, location);
                });
                socket.bind(0, address, () => {
                    if (done) return;
                    try {
                        socket.setMulticastInterface(address);
                    } catch (err) {
                        return fail(err as Error);
                    }
                    socket.send(search, port, host, (err) => {
                        if (err) fail(err);
                    });
                });
            }
        });
    }
    private async loadGateway(): Promise<Gateway> {
        const location = this.options.gatewayUrl || await this.discoverLocation();
        const locationUrl = new URL(location);
        if (locationUrl.protocol !== "http:" || !isLocalNetworkHost(locationUrl.hostname)) {
            throw new UpnpError("the UPnP gateway is not on the local network");
        }
        const res = await fetch(locationUrl, {
            redirect: "error",
            signal: AbortSignal.timeout(this.options.timeoutMs),
        });
        if (!res.ok) throw new UpnpError(`gateway description answered ${res.status}`);
        const xml = await res.text();

        const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/g)].map((m) => ({
            type: xmlTag(m[1], "serviceType"),
            control: xmlTag(m[1], "controlURL"),
        }));
        for (const wanType of WAN_SERVICES) {
            const service = services.find((s) => s.type === wanType && s.control);
            if (!service) continue;
            const controlUrl = new URL(service.control!, locationUrl);
            // never follow a description that points the control calls to another host
            if (controlUrl.host !== locationUrl.host) {
                throw new UpnpError("the UPnP control url points to another host");
            }
            return { controlUrl: controlUrl.href, serviceType: wanType };
        }
        throw new UpnpError("the gateway has no WAN connection service");
    }

    private async getGateway() {
        this.gateway ??= await this.loadGateway();
        return this.gateway;
    }

    private async soap(action: string, args: Array<[string, string | number]>) {
        const gateway = await this.getGateway();
        const body = args.map(([k, v]) => `<${k}>${xmlEscape(String(v))}</${k}>`).join("");
        const envelope = `<?xml version="1.0"?>`
            + `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" `
            + `s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>`
            + `<u:${action} xmlns:u="${gateway.serviceType}">${body}</u:${action}>`
            + `</s:Body></s:Envelope>`;
        let res: Response;
        try {
            res = await fetch(gateway.controlUrl, {
                method: "POST",
                headers: {
                    "content-type": "text/xml; charset=\"utf-8\"",
                    soapaction: `"${gateway.serviceType}#${action}"`,
                },
                body: envelope,
                redirect: "error",
                signal: AbortSignal.timeout(this.options.timeoutMs),
            });
        } catch (err) {
            // the router may have rebooted and changed its control url, discover again next time
            this.gateway = undefined;
            throw err;
        }
        const text = await res.text();
        if (!res.ok) {
            const code = Number(xmlTag(text, "errorCode"));
            const description = xmlTag(text, "errorDescription");
            throw new UpnpError(
                `${action} failed (${res.status}${code ? ` / ${code}` : ""}${description ? ` ${description}` : ""})`,
                code || undefined,
            );
        }
        return text;
    }

    async getExternalIp(): Promise<string> {
        const text = await this.soap("GetExternalIPAddress", []);
        const ip = xmlTag(text, "NewExternalIPAddress");
        if (!ip || !isIP(ip)) throw new UpnpError("the gateway returned no external IP");
        return ip;
    }

    private async lanAddress(): Promise<string> {
        const gateway = await this.getGateway();
        const { hostname } = new URL(gateway.controlUrl);
        // connecting a UDP socket sends nothing, it only picks the local address used to reach the router
        const socket = dgram.createSocket("udp4");
        try {
            return await new Promise<string>((resolve, reject) => {
                socket.once("error", reject);
                socket.connect(9, hostname, () => resolve(socket.address().address));
            });
        } finally {
            socket.close();
        }
    }

    /** Adds the mapping, or renews it when it already exists for this machine. */
    async addMapping(mapping: PortMapping) {
        const internalHost = mapping.internalHost || await this.lanAddress();
        const add = (lease: number) =>
            this.soap("AddPortMapping", [
                ["NewRemoteHost", ""],
                ["NewExternalPort", mapping.externalPort],
                ["NewProtocol", "TCP"],
                ["NewInternalPort", mapping.internalPort],
                ["NewInternalClient", internalHost],
                ["NewEnabled", 1],
                ["NewPortMappingDescription", mapping.description],
                ["NewLeaseDuration", lease],
            ]);
        try {
            await add(mapping.leaseSeconds);
            return mapping.leaseSeconds;
        } catch (err) {
            if (!(err instanceof UpnpError) || err.code !== ONLY_PERMANENT_LEASES || !mapping.leaseSeconds) {
                throw err;
            }
            await add(0);
            return 0;
        }
    }

    async deleteMapping(externalPort: number) {
        await this.soap("DeletePortMapping", [
            ["NewRemoteHost", ""],
            ["NewExternalPort", externalPort],
            ["NewProtocol", "TCP"],
        ]);
    }
}

export interface Log {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
}

/** the part of UpnpClient the mapper needs, so tests can use a fake */
export interface PortMappingClient {
    addMapping(mapping: PortMapping): Promise<number>;
    deleteMapping(externalPort: number): Promise<void>;
}

/**
 * Keeps one port mapping alive: adds it, renews it at half of the lease, retries soon after a
 * failure and removes it on stop. A router that only allows permanent mappings gets one without expiry.
 */
export class UpnpPortMapper {
    private timer?: ReturnType<typeof setTimeout>;
    private stopped = true;
    private mapped = false;
    private failing = false;

    constructor(
        private client: PortMappingClient,
        private mapping: PortMapping,
        private log: Log,
        private retryMs = 60_000,
    ) {}

    start() {
        this.stopped = false;
        void this.renew();
    }

    private schedule(ms: number) {
        if (this.stopped) return;
        this.timer = setTimeout(() => void this.renew(), ms);
        this.timer.unref?.();
    }

    private async renew() {
        // a permanent mapping (lease 0) is still re-added every 12 h, in case the router forgot it
        const halfLeaseMs = (this.mapping.leaseSeconds || 43_200) * 500;
        try {
            await this.client.addMapping(this.mapping);
            if (!this.mapped || this.failing) {
                this.log.info(`UPnP: port ${this.mapping.externalPort} is open on the router`);
            }
            this.mapped = true;
            this.failing = false;
            if (this.stopped) {
                // stop() ran while the request was in flight
                await this.stop();
                return;
            }
            this.schedule(halfLeaseMs);
        } catch (err) {
            if (!this.failing) {
                this.log.warn(`UPnP: could not open port ${this.mapping.externalPort}, retrying`, err);
            }
            this.failing = true;
            this.schedule(Math.min(this.retryMs, halfLeaseMs));
        }
    }

    async stop() {
        this.stopped = true;
        clearTimeout(this.timer);
        if (!this.mapped) return;
        this.mapped = false;
        try {
            await this.client.deleteMapping(this.mapping.externalPort);
            this.log.info(`UPnP: port ${this.mapping.externalPort} closed on the router`);
        } catch (err) {
            this.log.warn("UPnP: could not remove the port mapping", err);
        }
    }
}
