import { sqliteAdapter } from "@payloadcms/db-sqlite";
import { buildConfig } from "payload";
import { poppyPlugin } from "payload-poppy";

const mode = process.env.OAUTH_MODE;
const domain = process.env.TEST_HOST ?? "example.test";

export default buildConfig({
  db: sqliteAdapter({ client: { url: "file::memory:" } }),
  secret: "local-fixture",
  endpoints: [{ path: "/health", method: "get", handler: () => Response.json({ ok: true }) }],
  plugins: [
    poppyPlugin({
      organization: { name: "Example", domain },
      hosts: [domain, "www.example.test", "shop.example.test:8443"],
      oauth:
        mode === "configured" || mode === "disabled"
          ? { issuer: `https://${domain}`, disabled: mode === "disabled" }
          : undefined,
      auth: mode === "configured" ? { scopes: { "orders:read": "View your orders" } } : undefined,
    }),
  ],
});
