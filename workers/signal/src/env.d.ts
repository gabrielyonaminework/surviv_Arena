// the bindings of wrangler.toml, for `import { env, exports } from "cloudflare:workers"` in the tests
declare namespace Cloudflare {
    interface GlobalProps {
        mainModule: typeof import("./index.ts");
    }
    interface Env {
        ROOMS: DurableObjectNamespace<import("./room.ts").SignalRoom>;
        LIMITER: DurableObjectNamespace<import("./limiter.ts").IpLimiter>;
        ALLOWED_ORIGINS: string;
    }
}
