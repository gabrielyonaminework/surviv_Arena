import dgram from "node:dgram";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isPublicIp, PublicUrl, type PublicUrlOptions } from "../../server/src/api/publicUrl.ts";
import {
    localInterfaceAddresses,
    type PortMapping,
    type PortMappingClient,
    UpnpClient,
    UpnpError,
    UpnpPortMapper,
} from "../../server/src/api/upnp.ts";

// Nothing here talks to a real router or to the internet: IP services are a fetch mock, the router is
// a fake HTTP + SSDP server on 127.0.0.1.

const silent = { info: () => {}, warn: () => {} };

const auto = {
    enabled: true,
    port: 3000,
    protocol: "http" as const,
    intervalSeconds: 300,
    timeoutMs: 1000,
    services: ["https://ip.test/a", "https://ip.test/b"],
};

/** answers each service url with the given text or fails when the value is an Error */
function fakeFetch(answers: Record<string, string | Error>) {
    const calls: string[] = [];
    const fn = (async (input: string | URL | Request) => {
        const url = String(input);
        calls.push(url);
        const answer = answers[url];
        if (answer instanceof Error || answer === undefined) throw answer ?? new Error("no route");
        return new Response(answer, { status: 200 });
    }) as typeof fetch;
    return { fn, calls };
}

function publicUrl(options: Partial<PublicUrlOptions> & { answers?: Record<string, string | Error> }) {
    const { answers = {}, ...rest } = options;
    const net = fakeFetch(answers);
    const url = new PublicUrl({ auto, fetchFn: net.fn, ...rest }, silent);
    return { url, net };
}

describe("isPublicIp", () => {
    test("accepts internet addresses and rejects private, CGNAT, loopback and junk", () => {
        expect(isPublicIp("203.0.113.7")).toBe(true);
        expect(isPublicIp("2001:db8::1")).toBe(true);
        for (const ip of ["10.0.0.1", "192.168.0.10", "172.20.1.1", "127.0.0.1", "100.64.0.1", "169.254.1.1"]) {
            expect(isPublicIp(ip)).toBe(false);
        }
        for (const ip of ["::1", "fe80::1", "fd00::1", "", "not an ip", "<html>", "1.2.3"]) {
            expect(isPublicIp(ip)).toBe(false);
        }
    });
});

describe("PublicUrl", () => {
    test("discovers the public IP and builds the invite address", async () => {
        const { url } = publicUrl({ answers: { "https://ip.test/a": "203.0.113.7\n" } });
        expect(url.url).toBeUndefined();
        await url.refresh();
        expect(url.url).toBe("http://203.0.113.7:3000");
    });

    test("falls back to the next service when one fails or answers garbage", async () => {
        const { url, net } = publicUrl({
            answers: { "https://ip.test/a": "<html>oops</html>", "https://ip.test/b": "198.51.100.9" },
        });
        await url.refresh();
        expect(url.url).toBe("http://198.51.100.9:3000");
        expect(net.calls).toEqual(["https://ip.test/a", "https://ip.test/b"]);
    });

    test("ignores a private answer", async () => {
        const { url } = publicUrl({
            answers: { "https://ip.test/a": "192.168.0.5", "https://ip.test/b": "203.0.113.1" },
        });
        await url.refresh();
        expect(url.url).toBe("http://203.0.113.1:3000");
    });

    test("uses the router IP first and skips the services", async () => {
        const { url, net } = publicUrl({
            getRouterIp: async () => "203.0.113.50",
            answers: { "https://ip.test/a": "203.0.113.7" },
        });
        await url.refresh();
        expect(url.url).toBe("http://203.0.113.50:3000");
        expect(net.calls).toEqual([]);
    });

    test("falls back to the services when the router is unreachable or behind CGNAT", async () => {
        for (const getRouterIp of [async () => Promise.reject(new UpnpError("no gateway")), async () => "100.70.1.1"]) {
            const { url } = publicUrl({ getRouterIp, answers: { "https://ip.test/a": "203.0.113.7" } });
            await url.refresh();
            expect(url.url).toBe("http://203.0.113.7:3000");
        }
    });

    test("a new IP replaces the address without restarting", async () => {
        const answers: Record<string, string | Error> = { "https://ip.test/a": "203.0.113.7" };
        const { url } = publicUrl({ answers });
        await url.refresh();
        expect(url.url).toBe("http://203.0.113.7:3000");
        answers["https://ip.test/a"] = "203.0.113.99";
        await url.refresh();
        expect(url.url).toBe("http://203.0.113.99:3000");
    });

    test("a failed lookup keeps the last address and never throws", async () => {
        const answers: Record<string, string | Error> = { "https://ip.test/a": "203.0.113.7" };
        const { url } = publicUrl({ answers });
        await url.refresh();
        answers["https://ip.test/a"] = new Error("offline");
        await expect(url.refresh()).resolves.toBeUndefined();
        expect(url.url).toBe("http://203.0.113.7:3000");
    });

    test("a total failure from the start leaves the address unset", async () => {
        const { url } = publicUrl({ getRouterIp: async () => Promise.reject(new Error("x")) });
        await expect(url.refresh()).resolves.toBeUndefined();
        expect(url.url).toBeUndefined();
    });

    test("a service that never answers is cut by the timeout", async () => {
        const hang = ((_input: unknown, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            })) as typeof fetch;
        const url = new PublicUrl(
            { auto: { ...auto, timeoutMs: 30, services: ["https://ip.test/a"] }, fetchFn: hang },
            silent,
        );
        await url.refresh();
        expect(url.url).toBeUndefined();
    });

    test("wraps an IPv6 address in brackets", async () => {
        const { url } = publicUrl({ answers: { "https://ip.test/a": "2001:db8::1" } });
        await url.refresh();
        expect(url.url).toBe("http://[2001:db8::1]:3000");
    });

    test("the fixed arenaPublicUrl wins and nothing is looked up", async () => {
        const { url, net } = publicUrl({
            fixedUrl: "http://home.example:3000",
            getRouterIp: async () => "203.0.113.7",
            answers: { "https://ip.test/a": "203.0.113.7" },
        });
        url.start();
        await url.refresh();
        url.stop();
        expect(url.url).toBe("http://home.example:3000");
        expect(net.calls).toEqual([]);
    });

    test("with auto off and no fixed url the address stays unset", () => {
        const { url, net } = publicUrl({
            auto: { ...auto, enabled: false },
            answers: { "https://ip.test/a": "203.0.113.7" },
        });
        url.start();
        url.stop();
        expect(url.url).toBeUndefined();
        expect(net.calls).toEqual([]);
    });

    describe("on a timer", () => {
        beforeEach(() => void vi.useFakeTimers());
        afterEach(() => void vi.useRealTimers());

        test("looks the IP up again every interval", async () => {
            const answers: Record<string, string | Error> = { "https://ip.test/a": "203.0.113.7" };
            const { url } = publicUrl({ answers });
            url.start();
            await vi.advanceTimersByTimeAsync(0);
            expect(url.url).toBe("http://203.0.113.7:3000");

            answers["https://ip.test/a"] = "203.0.113.8";
            await vi.advanceTimersByTimeAsync(299_000);
            expect(url.url).toBe("http://203.0.113.7:3000");
            await vi.advanceTimersByTimeAsync(2_000);
            expect(url.url).toBe("http://203.0.113.8:3000");
            url.stop();
        });
    });
});

describe("UpnpPortMapper", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    const mapping: PortMapping = {
        externalPort: 3000,
        internalPort: 3000,
        leaseSeconds: 1000,
        description: "test",
    };

    function fakeClient() {
        const calls: string[] = [];
        let fail = false;
        const client: PortMappingClient = {
            addMapping: async () => {
                calls.push("add");
                if (fail) throw new Error("router busy");
                return 1000;
            },
            deleteMapping: async (port) => void calls.push(`delete ${port}`),
        };
        return { client, calls, setFail: (v: boolean) => void (fail = v) };
    }

    test("opens the port at start and renews at half of the lease, before it expires", async () => {
        const { client, calls } = fakeClient();
        const mapper = new UpnpPortMapper(client, mapping, silent);
        mapper.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(calls).toEqual(["add"]);

        await vi.advanceTimersByTimeAsync(499_000);
        expect(calls).toEqual(["add"]);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(calls).toEqual(["add", "add"]);
        await vi.advanceTimersByTimeAsync(500_000);
        expect(calls).toEqual(["add", "add", "add"]);
        await mapper.stop();
    });

    test("retries soon after a failure and keeps renewing once it works", async () => {
        const { client, calls, setFail } = fakeClient();
        setFail(true);
        const mapper = new UpnpPortMapper(client, mapping, silent, 60_000);
        mapper.start();
        await vi.advanceTimersByTimeAsync(0);
        expect(calls).toEqual(["add"]);

        await vi.advanceTimersByTimeAsync(61_000);
        expect(calls).toEqual(["add", "add"]);
        setFail(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(calls).toEqual(["add", "add", "add"]);
        await vi.advanceTimersByTimeAsync(500_000);
        expect(calls).toHaveLength(4);
        await mapper.stop();
    });

    test("removes the mapping on stop and stops renewing", async () => {
        const { client, calls } = fakeClient();
        const mapper = new UpnpPortMapper(client, mapping, silent);
        mapper.start();
        await vi.advanceTimersByTimeAsync(0);
        await mapper.stop();
        expect(calls).toEqual(["add", "delete 3000"]);
        await vi.advanceTimersByTimeAsync(2_000_000);
        expect(calls).toEqual(["add", "delete 3000"]);
    });

    test("does not remove a mapping it never opened", async () => {
        const { client, calls, setFail } = fakeClient();
        setFail(true);
        const mapper = new UpnpPortMapper(client, mapping, silent);
        mapper.start();
        await vi.advanceTimersByTimeAsync(0);
        await mapper.stop();
        expect(calls).toEqual(["add"]);
    });
});

interface FakeRouter {
    soapCalls: Array<{ action: string; body: string }>;
    gatewayUrl: string;
    ssdpPort: number;
    /** SOAP actions that answer with a UPnP error code */
    errors: Record<string, number>;
    close(): Promise<void>;
}

/** a router on 127.0.0.1: SSDP answer + device description + SOAP control */
async function startFakeRouter(opts: { controlHost?: string; ssdpOnlyFrom?: string } = {}): Promise<FakeRouter> {
    const soapCalls: FakeRouter["soapCalls"] = [];
    const errors: Record<string, number> = {};
    const service = "urn:schemas-upnp-org:service:WANIPConnection:1";
    const server = http.createServer((req, res) => {
        if (req.url === "/desc.xml") {
            const control = opts.controlHost ? `http://${opts.controlHost}/ctl` : "/ctl";
            res.end(
                `<root><device><serviceList>`
                    + `<service><serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/other</controlURL></service>`
                    + `<service><serviceType>${service}</serviceType><controlURL>${control}</controlURL></service>`
                    + `</serviceList></device></root>`,
            );
            return;
        }
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
            const action = /#(\w+)"/.exec(String(req.headers.soapaction))?.[1] ?? "";
            soapCalls.push({ action, body });
            if (errors[action]) {
                res.statusCode = 500;
                res.end(`<e><errorCode>${errors[action]}</errorCode><errorDescription>nope</errorDescription></e>`);
                return;
            }
            res.end(
                action === "GetExternalIPAddress"
                    ? `<r><NewExternalIPAddress>203.0.113.77</NewExternalIPAddress></r>`
                    : `<r/>`,
            );
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const httpPort = (server.address() as AddressInfo).port;
    const gatewayUrl = `http://127.0.0.1:${httpPort}/desc.xml`;

    const udp = dgram.createSocket("udp4");
    udp.on("message", (_msg, rinfo) => {
        udp.send(`HTTP/1.1 200 OK\r\nLOCATION: ${gatewayUrl}\r\nST: x\r\n\r\n`, rinfo.port, rinfo.address);
    });
    await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));

    return {
        soapCalls,
        gatewayUrl,
        ssdpPort: udp.address().port,
        errors,
        close: async () => {
            udp.close();
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        },
    };
}

describe("UpnpClient (fake router)", () => {
    let router: FakeRouter | undefined;
    afterEach(async () => {
        await router?.close();
        router = undefined;
    });

    const mapping: PortMapping = {
        externalPort: 3000,
        internalPort: 3001,
        internalHost: "192.168.0.20",
        leaseSeconds: 43200,
        description: "surviv <Arena>",
    };

    test("finds the gateway by SSDP and reads the external IP", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({
            timeoutMs: 1000,
            ssdpHost: "127.0.0.1",
            ssdpPort: router.ssdpPort,
            interfaces: ["127.0.0.1"],
        });
        expect(await client.getExternalIp()).toBe("203.0.113.77");
        expect(router.soapCalls.map((c) => c.action)).toEqual(["GetExternalIPAddress"]);
    });

    test("searches from every interface and keeps the one the router answers", async () => {
        router = await startFakeRouter({ ssdpOnlyFrom: "127.0.0.2" });
        const client = new UpnpClient({
            timeoutMs: 1000,
            ssdpHost: "127.0.0.1",
            ssdpPort: router.ssdpPort,
            interfaces: ["127.0.0.3", "127.0.0.2"],
        });
        expect(await client.getExternalIp()).toBe("203.0.113.77");
    });

    test("skips an interface that cannot send and still finds the router", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({
            timeoutMs: 1000,
            ssdpHost: "127.0.0.1",
            ssdpPort: router.ssdpPort,
            // 203.0.113.9 is not an address of this machine, so the bind fails
            interfaces: ["203.0.113.9", "127.0.0.1"],
        });
        expect(await client.getExternalIp()).toBe("203.0.113.77");
    });

    test("fails fast when no interface can search", async () => {
        const noInterfaces = new UpnpClient({ timeoutMs: 1000, interfaces: [] });
        await expect(noInterfaces.getExternalIp()).rejects.toThrow("no network interface");
        const unusable = new UpnpClient({ timeoutMs: 5000, interfaces: ["203.0.113.9"] });
        const started = Date.now();
        await expect(unusable.getExternalIp()).rejects.toThrow();
        expect(Date.now() - started).toBeLessThan(2000);
    });

    test("only searches from private LAN addresses of this machine", () => {
        for (const address of localInterfaceAddresses()) {
            expect(address).toMatch(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/);
        }
    });

    test("fails after the timeout when no gateway answers", async () => {
        const silentSocket = dgram.createSocket("udp4");
        await new Promise<void>((resolve) => silentSocket.bind(0, "127.0.0.1", resolve));
        const client = new UpnpClient({
            timeoutMs: 50,
            ssdpHost: "127.0.0.1",
            ssdpPort: silentSocket.address().port,
            interfaces: ["127.0.0.1"],
        });
        await expect(client.getExternalIp()).rejects.toThrow("no UPnP gateway");
        silentSocket.close();
    });

    test("adds one TCP mapping with the lease, escaping the description", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        expect(await client.addMapping(mapping)).toBe(43200);
        const [call] = router.soapCalls;
        expect(call.action).toBe("AddPortMapping");
        expect(call.body).toContain("<NewExternalPort>3000</NewExternalPort>");
        expect(call.body).toContain("<NewInternalPort>3001</NewInternalPort>");
        expect(call.body).toContain("<NewProtocol>TCP</NewProtocol>");
        expect(call.body).toContain("<NewInternalClient>192.168.0.20</NewInternalClient>");
        expect(call.body).toContain("<NewLeaseDuration>43200</NewLeaseDuration>");
        expect(call.body).toContain("surviv &#60;Arena&#62;");
    });

    test("finds this machine's LAN address when it is not configured", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        await client.addMapping({ ...mapping, internalHost: undefined });
        expect(router.soapCalls[0].body).toContain("<NewInternalClient>127.0.0.1</NewInternalClient>");
    });

    test("asks again without expiry when the router only allows permanent mappings", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        router.errors["AddPortMapping"] = 725;
        // the second call fails the same way in this fake, which proves it was made with lease 0 only
        await expect(client.addMapping(mapping)).rejects.toMatchObject({ code: 725 });
        expect(router.soapCalls.map((c) => c.body.match(/<NewLeaseDuration>(\d+)/)?.[1])).toEqual(["43200", "0"]);
    });

    test("removes the mapping", async () => {
        router = await startFakeRouter();
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        await client.deleteMapping(3000);
        expect(router.soapCalls[0].action).toBe("DeletePortMapping");
        expect(router.soapCalls[0].body).toContain("<NewExternalPort>3000</NewExternalPort>");
    });

    test("surfaces the router error code (for example a port already taken)", async () => {
        router = await startFakeRouter();
        router.errors["AddPortMapping"] = 718;
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        await expect(client.addMapping(mapping)).rejects.toMatchObject({ code: 718 });
    });

    test("refuses a gateway outside the local network", async () => {
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: "http://8.8.8.8/desc.xml" });
        await expect(client.getExternalIp()).rejects.toThrow("not on the local network");
    });

    test("refuses a description whose control url points to another host", async () => {
        router = await startFakeRouter({ controlHost: "127.0.0.2:9" });
        const client = new UpnpClient({ timeoutMs: 1000, gatewayUrl: router.gatewayUrl });
        await expect(client.getExternalIp()).rejects.toThrow("another host");
    });
});
