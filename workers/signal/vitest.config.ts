import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The tests run inside the Workers runtime (workerd, through Miniflare): no login, no deploy.
export default defineConfig({
    plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.toml" } })],
});
