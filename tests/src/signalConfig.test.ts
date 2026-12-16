import { afterEach, describe, expect, test, vi } from "vitest";
import { inviteSignalParams, resolveSignalConfig } from "../../client/src/arena/signal/signalConfig.ts";
import { WorkerSignalTransport } from "../../client/src/arena/signal/workerSignalTransport.ts";

const WORKER = "wss://signal.example.workers.dev/signal";

describe("resolveSignalConfig", () => {
    test("the local server is the default", () => {
        expect(resolveSignalConfig("")).toEqual({ kind: "http" });
        expect(resolveSignalConfig("?arena=ABCDE")).toEqual({ kind: "http" });
        expect(resolveSignalConfig("?signal=nonsense")).toEqual({ kind: "http" });
    });

    test("Trystero needs no address: the public relays are the default, a relay of our own is optional", () => {
        expect(resolveSignalConfig("?signal=trystero")).toEqual({ kind: "trystero" });
        expect(resolveSignalConfig("?signal=trystero&signalUrl=ws%3A%2F%2F127.0.0.1%3A9601")).toEqual({
            kind: "trystero",
            url: "ws://127.0.0.1:9601/",
        });
        // the Worker of the build is not a Trystero relay
        expect(resolveSignalConfig("?signal=trystero", WORKER)).toEqual({ kind: "trystero" });
        expect(resolveSignalConfig("?signal=trystero&signalUrl=javascript:1")).toEqual({ kind: "trystero" });
    });

    test("the query picks the Worker and its address", () => {
        const query = `?signal=worker&signalUrl=${encodeURIComponent(WORKER)}`;
        expect(resolveSignalConfig(query)).toEqual({ kind: "worker", url: WORKER });
        expect(resolveSignalConfig("?signal=http&signalUrl=" + encodeURIComponent(WORKER))).toEqual({ kind: "http" });
    });

    test("a Worker with no usable address falls back to the local server", () => {
        expect(resolveSignalConfig("?signal=worker")).toEqual({ kind: "http" });
        for (const bad of ["javascript:alert(1)", "https://signal.example/signal", "not a url"]) {
            expect(resolveSignalConfig(`?signal=worker&signalUrl=${encodeURIComponent(bad)}`)).toEqual({
                kind: "http",
            });
        }
    });

    test("a build made for a Worker defaults to it, the query can still pick the local server", () => {
        expect(resolveSignalConfig("", WORKER)).toEqual({ kind: "worker", url: WORKER });
        expect(resolveSignalConfig("?signal=http", WORKER)).toEqual({ kind: "http" });
        expect(resolveSignalConfig("", "http://not-a-socket")).toEqual({ kind: "http" });
    });
});

describe("inviteSignalParams", () => {
    test("a guest of the default transport needs nothing in the link", () => {
        expect(inviteSignalParams({ kind: "http" })).toEqual({});
        expect(inviteSignalParams({ kind: "worker", url: WORKER }, WORKER)).toEqual({});
    });

    test("any other transport is named in the link", () => {
        expect(inviteSignalParams({ kind: "worker", url: WORKER })).toEqual({ signal: "worker", signalUrl: WORKER });
        expect(inviteSignalParams({ kind: "http" }, WORKER)).toEqual({ signal: "http" });
        expect(inviteSignalParams({ kind: "trystero" })).toEqual({ signal: "trystero" });
        expect(inviteSignalParams({ kind: "trystero", url: "ws://127.0.0.1:9601/" })).toEqual({
            signal: "trystero",
            signalUrl: "ws://127.0.0.1:9601/",
        });
    });

    test("what the link adds is read back as the same transport", () => {
        const config = { kind: "worker", url: WORKER } as const;
        const search = "?" + new URLSearchParams(inviteSignalParams(config)).toString();
        expect(resolveSignalConfig(search)).toEqual(config);
    });
});

describe("WorkerSignalTransport", () => {
    afterEach(() => vi.unstubAllGlobals());

    function open(room?: string) {
        const urls: string[] = [];
        vi.stubGlobal(
            "WebSocket",
            class {
                static OPEN = 1;
                constructor(url: string) {
                    urls.push(url);
                }
            },
        );
        const transport = new WorkerSignalTransport(WORKER, room, () => {});
        return { transport, url: urls[0] };
    }

    test("a host connects to the bare address, a guest names its room", () => {
        expect(open().url).toBe(WORKER);
        expect(open("ABCDEFGH").url).toBe(`${WORKER}?room=ABCDEFGH`);
        expect(open().transport.kind).toBe("worker");
    });
});
