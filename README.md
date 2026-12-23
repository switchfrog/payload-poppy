# payload-poppy

Serve [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec) discovery (`/.well-known/poppy.json`) and [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth 2.0 protected-resource metadata (`/.well-known/oauth-protected-resource`) from Payload CMS 3 on the Next.js App Router.

Payload mounts custom endpoints under `/api`, whereas personal agents look for `/.well-known/*` at the origin root. `poppyPlugin` validates and precompiles your public documents once in `payload.config.ts`, and explicit Next.js route handlers serve them per `Host`—no static files leaking production domains on preview deploys, and no need to wake the database for a few lines of JSON.

```sh
npm install payload-poppy
```

ESM-only, like Payload 3. Requires `payload` `^3.0.0` and Node.js `>=22.18` on a server deployment (not `output: "export"`).

## Quickstart

In `payload.config.ts`, add `poppyPlugin` to `plugins`:

```ts
import { buildConfig } from "payload";
import { poppyPlugin } from "payload-poppy";

export default buildConfig({
  // ...your db, secret, collections, and other plugins
  plugins: [poppyPlugin({ organization: { name: "Example", domain: "example.com" } })],
});
```

Create `app/.well-known/poppy.json/route.ts` (or under `src/app/` if your app lives in `src/`):

```ts
import config from "@payload-config";
import { createPoppyHandlers } from "payload-poppy";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = createPoppyHandlers(config).poppy;
```

Only `GET` and `HEAD` serve the document; re-exporting the remaining methods returns `405` with `Allow: GET, HEAD` and `Cache-Control: no-store` instead of Next.js answering `OPTIONS` on its own.

Start your dev server and pass your configured `Host` header (`Host: localhost:3000` returns a JSON `404` by design):

```sh
curl -i -H 'Host: example.com' http://127.0.0.1:3000/.well-known/poppy.json
```

Expect `200` JSON—`"web": {}` advertises signed-out web browsing:

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example", "domain": "example.com" },
  "web": {}
}
```

To open the endpoint directly in a local browser during development, add `"127.0.0.1:3000"` to `hosts` (`localhost` is rejected).

## OAuth metadata (`/.well-known/oauth-protected-resource`)

Routes in `payload-poppy` are always explicit App Router files—`poppyPlugin` never registers endpoints automatically. Unless your app already serves `/.well-known/oauth-protected-resource`, create `app/.well-known/oauth-protected-resource/route.ts`:

```ts
import config from "@payload-config";
import { createPoppyHandlers } from "payload-poppy";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = createPoppyHandlers(config).oauth;
```

Mount this file even without OAuth: it returns a JSON `404` (`{"statusCode":404}`), telling agents cleanly that there is no issuer rather than letting a catch-all page return `200 text/html`. If another route in your app owns `/.well-known/oauth-protected-resource`, omit this file and pass `manageOAuthRoute: false` to `poppyPlugin` (calling `.oauth` when `manageOAuthRoute` is `false` throws).

To publish RFC 9728 metadata, point `oauth.issuer` (or `supabaseUrl`) at your authorization server and describe scopes under top-level `auth`:

```ts
import { poppyPlugin, type PoppyOptions } from "payload-poppy";

poppyPlugin({
  organization: { name: "Example", domain: "example.com" },
  oauth: { issuer: "https://auth.example.com" },
  auth: {
    scopes: { "orders:read": "Read your order history" },
    scope_hints: { "orders:read": { changes: "none", personal_data: true } },
  },
} satisfies PoppyOptions);
```

`oauth` (or `supabaseUrl: "https://<project>.supabase.co"`, which derives `<origin>/auth/v1`) identifies the issuer, while top-level `auth` publishes `scopes` and `scope_hints` in `poppy.json` (do not nest `scopes` inside `oauth`). The metadata route serves `resource: "https://<matched-host>"`, `authorization_servers`, and a deduplicated `scopes_supported` list combining `oauth.scopes_supported`, `auth.scopes` keys, `poppy:browser-sign-in` (when `web.browser_session_endpoint` is set and sign-in is active), and `mediated-sign-in` v1 `scopes`, omitting the field when empty.

List `https://example.com` (no trailing slash) in your issuer's RFC 8414 `protected_resources`. To pause agent sign-in while keeping issuer identity published, set `oauth.disabled: true` (adds `auth.disabled: true` in `poppy.json`) and omit `auth.scopes`, `auth.scope_hints`, any non-empty `oauth.scopes_supported`, and `extensions["mediated-sign-in"]`.

## APIs, browser sessions, and options

`payload-poppy` only publishes discovery metadata—it does not implement sign-in, verify sessions, or turn Payload collections into agent APIs. Everything in `PoppyOptions` is public; keep secrets out of it.

For [browser join](https://personalagentprotocol.org/docs/1.0/spec#web-browsing), set `web.browser_session_endpoint` to the `https://` base URL of your join flow (no trailing slash or query string). If browser sign-in grants full account access, set `web.unscoped: true`; when sign-in is enabled, `payload-poppy` fills a default full-access description for `auth.scopes["poppy:browser-sign-in"]` unless you supply your own localized text (which must still state full account access). For API-only services with no website, set `web: { disabled: true }` alongside `apis` or `agent`:

```ts
poppyPlugin({
  organization: { name: "Example", domain: "example.com" },
  web: { disabled: true },
  apis: [
    { type: "openapi", url: "https://example.com/openapi.json", description: "Orders" },
    { type: "mcp", url: "https://example.com/mcp", description: "Search the catalog" },
  ],
});
```

`poppyPlugin(options)` validates at startup and throws `PoppyConfigError` (a `TypeError` subclass) on invalid hosts, non-`https://` URLs, `:443` ports, fragments, dot segments, or conflicting settings. `createPoppyHandlers` exposes only `.poppy` and `.oauth`—it does not auto-mount RFC 9728 subpaths (if a same-host MCP endpoint requires `/.well-known/oauth-protected-resource/mcp`, serve that route explicitly in your app).

| Option | Purpose |
| --- | --- |
| `organization` | Required `{ name, domain, logo_uri? }` (`domain` is a dotted DNS host or canonical IPv4 without scheme, path, or `:443`). |
| `hosts` | Exact `host` / `host:port` allowlist replacing `[organization.domain]`, e.g. `["example.com", "www.example.com"]`. |
| `enabled` | `true` (default) serves documents; `false` returns JSON `404`. |
| `manageOAuthRoute` | `true` (default) enables `createPoppyHandlers(config).oauth`; set `false` when your app serves its own RFC 9728 route (and omit `oauth.scopes_supported`). |
| `web` | Defaults to `{}` (signed-out browsing); optional `browser_session_endpoint`, `unscoped`, and `disabled`. |
| `apis` | `{ type: "openapi" \| "mcp", url, description }[]`. When `manageOAuthRoute` is `true`, same-host `mcp` URLs require a lowercase host, no query, and no root trailing slash. |
| `oauth` | `{ issuer, disabled?, scopes_supported? }` (`issuer` takes no query; omit `issuer` with `supabaseUrl`). |
| `auth` | `{ scopes?, scope_hints? }` for `poppy.json` (requires `oauth` or `supabaseUrl`). |
| `supabaseUrl` | Supabase project origin (`https://<project>.supabase.co`, no query); derives `oauth.issuer` at `/auth/v1`. |
| `agent` | `{ protocols }` list (`{ type, endpoint, description, access? }`). `type: "poppy"` rejects trailing slashes and accepts `access` (`"session" \| "signed_in"`); `type: "ucp"` requires `extensions.ucp` version `"1"` and a single host's `/.well-known/ucp`. |
| `tasks` | `{ endpoint }` HTTPS URL for your task service. |
| `extensions` | Standard names (`browser-control`, `disclosures`, `links`, `mediated-sign-in`, `operations`, `ucp`) or `<domain>/<name>` mapped to `{ version, endpoint?, ... }[]`. |
| `supported_versions` | Other `major.minor` versions mapped to separate `https://` URLs on the serving host (single-host configs only). |

Exports `poppyPlugin`, `createPoppyHandlers`, and `type PoppyOptions`.

## Deployment, `next-poppy`, and cache rules

Exclude both `/.well-known/*` paths from login and locale middleware redirects, and forward the original `Host` header at your reverse proxy (`X-Forwarded-Host` and `Forwarded` are ignored). Unlisted hosts, `enabled: false`, and query strings (including a bare `?`) return a JSON `404` (`{"statusCode":404}`). On active documents, `GET` and `HEAD` return `200`, `If-None-Match: *` returns an empty `304` (without `Content-Type`), and a non-`*` `If-Match` returns `412`.

Only one package should own `/.well-known/*`: do not mount `next-poppy` route handlers or `discovery.proxy` alongside `payload-poppy`, as Next.js `proxy.ts` / `middleware.ts` runs first and shadows these `route.ts` files. `poppyHeaders()` from `next-poppy` only generates `next.config.ts` header rules, so it composes cleanly.

Both handlers send `Cache-Control: no-store`, `Vary: Host`, and `X-Content-Type-Options: nosniff`. A wildcard `Cache-Control` rule in `next.config.ts` can overwrite `no-store` with `public`—even on a response carrying a cookie. Next.js applies the last matching rule per header, so put `/.well-known/*` rules **last** in `headers()` (or spread `...poppyHeaders()` from `next-poppy`):

```ts
async headers() {
  return [
    // ...your existing rules, including any wildcards
    {
      source: "/.well-known/poppy.json",
      headers: [{ key: "Cache-Control", value: "no-store" }],
    },
    {
      source: "/.well-known/oauth-protected-resource",
      headers: [{ key: "Cache-Control", value: "no-store" }],
    },
  ];
}
```

Omit the second entry if your app owns `/.well-known/oauth-protected-resource`. After deploying, verify the live headers past your CDN:

```sh
curl -I https://example.com/.well-known/poppy.json
curl -I https://example.com/.well-known/oauth-protected-resource
```

## Development

Requires Node.js 22.18+ (CI runs Node 24) and OpenSSL, with [`poppy-conformance`](https://github.com/switchfrog/poppy-conformance) built at `../poppy-conformance`. Until `poppy-core` is published to npm, set `POPPY_CORE` to the absolute path of a locally packed `poppy-core` tarball (installed into `check:package`'s temporary consumer directory) and install it before running checks:

```sh
(cd ../../packages/poppy-core && npm ci --ignore-scripts && npm pack)
export POPPY_CORE="$PWD/../../packages/poppy-core/poppy-core-0.1.0.tgz"
npm install --no-save --ignore-scripts "$POPPY_CORE"
npm run typecheck
npm test
npm run check:package
```

`check:package` validates the tarball with `publint` and `attw`, installs it into a temporary Payload + Next.js app, builds with Next.js, and runs HTTP and HTTPS conformance probes.

## License

[MIT](LICENSE)
