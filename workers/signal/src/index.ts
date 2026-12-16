import { IpLimiter } from "./limiter.ts";
import { isRoomCode, newRoomCode, parseOrigins } from "./protocol.ts";
import { SignalRoom } from "./room.ts";

export { IpLimiter, SignalRoom };

export interface Env {
    ROOMS: DurableObjectNamespace<SignalRoom>;
    LIMITER: DurableObjectNamespace<IpLimiter>;
    /** origins that may use the service, comma separated (see wrangler.toml) */
    ALLOWED_ORIGINS: string;
}

/** a socket that only tells the client the room is not there, for a code that cannot exist */
function unknownRoom(): Response {
    const { 0: client, 1: server } = new WebSocketPair();
    server.accept();
    server.send(JSON.stringify({ t: "error", error: "room_not_found" }));
    server.close(1000, "room_not_found");
    return new Response(null, { status: 101, webSocket: client });
}

export default {
    /**
     * `GET /signal` (WebSocket) with no query: a new room, the Worker makes the code.
     * `GET /signal?room=CODE`: joins that room. `GET /health`: "ok".
     */
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const origin = request.headers.get("Origin");
        // a browser always sends its Origin, a page of another site is refused (no Origin: not a browser)
        if (origin !== null && !parseOrigins(env.ALLOWED_ORIGINS).includes(origin)) {
            return new Response("origin not allowed", { status: 403 });
        }
        const cors: Record<string, string> = origin ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {};

        if (url.pathname === "/health") return new Response("ok", { headers: cors });
        if (url.pathname !== "/signal") return new Response("not found", { status: 404 });
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
            return new Response("expected a WebSocket", { status: 426, headers: cors });
        }

        const ip = request.headers.get("CF-Connecting-IP") ?? "local";
        const limiter = env.LIMITER.get(env.LIMITER.idFromName(ip));
        const wanted = url.searchParams.get("room");
        const tooMany = () => new Response("rate limited", { status: 429, headers: cors });
        if (!(await limiter.allow("connect"))) return tooMany();

        const toRoom = (code: string, role: "host" | "guest") => {
            const target = new URL(request.url);
            target.search = "";
            target.searchParams.set("role", role);
            target.searchParams.set("code", code);
            return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(target, request));
        };

        if (wanted !== null) {
            const code = wanted.toUpperCase().trim();
            return isRoomCode(code) ? toRoom(code, "guest") : unknownRoom();
        }

        if (!(await limiter.allow("host"))) return tooMany();
        // a code taken by another room (40 bits, it should not happen) is answered with 409
        for (let attempt = 0; attempt < 3; attempt++) {
            const response = await toRoom(newRoomCode(), "host");
            if (response.status !== 409) return response;
        }
        return new Response("could not make a room code", { status: 503, headers: cors });
    },
} satisfies ExportedHandler<Env>;
