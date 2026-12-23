import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PoppyConfigError } from "poppy-core";
import { buildConfig, type Config } from "payload";
import { createPoppyHandlers, poppyPlugin, type PoppyOptions } from "../src/index.ts";

const organization = { name: "Example", domain: "example.test" };
const issuer = "https://auth.example.test/shop";
const discovery = "/.well-known/poppy.json";
const metadata = "/.well-known/oauth-protected-resource";
const vectors: { id: string; config: PoppyOptions; valid: boolean }[] = JSON.parse(
  readFileSync("../poppy-conformance/vectors/config-vectors.json", "utf8"),
).vectors;

assert.ok(vectors.length >= 50, "Incomplete Poppy 1.0 vector suite");
for (const { id, config, valid } of vectors) {
  test(`Poppy vector: ${id}`, () => {
    if (valid) poppyPlugin(config);
    else assert.throws(() => poppyPlugin(config), PoppyConfigError);
  });
}

function base(): Config {
  return {
    secret: "fixture",
    custom: { existing: true },
    db: {
      defaultIDType: "number",
      init() {
        throw new Error("Discovery must not connect to a database");
      },
    },
  };
}

function handlers(options: PoppyOptions) {
  return createPoppyHandlers(buildConfig({ ...base(), plugins: [poppyPlugin(options)] }));
}

function request(path: string, headers: Record<string, string> = {}, method = "GET") {
  return new Request(`https://internal.test${path}`, {
    headers: { host: organization.domain, ...headers },
    method,
  });
}

test("Payload keeps custom data and app routes; rejects duplicate or missing plugins", async () => {
  const route = { path: metadata, method: "get", handler: () => new Response("owned") } as const;
  const plugin = poppyPlugin({ organization });
  const config = await buildConfig({ ...base(), plugins: [plugin], endpoints: [route] });
  assert.equal(config.custom?.existing, true);
  assert.ok(config.endpoints.some((endpoint) => endpoint.handler === route.handler));
  assert.ok(!config.endpoints.some((endpoint) => endpoint.path === discovery));
  await assert.rejects(buildConfig({ ...base(), plugins: [plugin, plugin] }), /Already registered/);
  await assert.rejects(
    createPoppyHandlers(buildConfig(base())).poppy.GET(request(discovery)),
    /poppyPlugin/,
  );
});

test("takes a public snapshot, including browser permissions, hints and extension data", async () => {
  const extra = { countries: ["CA"] };
  const options = {
    organization: { ...organization },
    supported_versions: { "0.4": "https://example.test/legacy.json" },
    web: { unscoped: true, browser_session_endpoint: "https://example.test/join" },
    oauth: { issuer, scopes_supported: ["orders", "orders"] },
    auth: {
      scopes: { orders: "View orders" },
      scope_hints: { orders: { changes: "none", personal_data: true } },
    },
    agent: {
      protocols: [
        {
          type: "poppy",
          endpoint: "https://example.test/chat",
          description: "Help",
          access: "signed_in",
        },
      ],
    },
    tasks: { endpoint: "https://example.test/tasks" },
    extensions: { "example.test/shipping": [{ version: "1", extra }] },
  } satisfies PoppyOptions;
  const { poppy, oauth } = handlers(options);
  extra.countries.push("GB");
  options.organization.name = "Changed";
  options.auth.scopes.orders = "Changed";
  const doc = await (await poppy.GET(request(discovery))).json();
  assert.deepEqual(doc.organization, organization);
  assert.equal(doc.protocol_version, "1.0");
  assert.deepEqual(doc.supported_versions, options.supported_versions);
  assert.equal(doc.auth.scopes.orders, "View orders");
  assert.equal(doc.auth.issuer, issuer);
  assert.match(doc.auth.scopes["poppy:browser-sign-in"], /full account access/);
  assert.deepEqual(doc.auth.scope_hints, options.auth.scope_hints);
  assert.deepEqual(doc.extensions["example.test/shipping"][0].extra, { countries: ["CA"] });
  assert.deepEqual(doc.agent, options.agent);
  assert.deepEqual(doc.tasks, options.tasks);
  assert.equal(doc.oauth, undefined);
  assert.deepEqual(await (await oauth.GET(request(metadata))).json(), {
    resource: "https://example.test",
    authorization_servers: [issuer],
    scopes_supported: ["orders", "poppy:browser-sign-in"],
  });
});

test("exact Host controls discovery, never forwarded fields or internal URL", async () => {
  const { poppy, oauth } = handlers({
    organization,
    hosts: ["shop.example.test:8443"],
    oauth: { issuer, scopes_supported: [] },
  });
  const host = "SHOP.EXAMPLE.TEST:8443";
  const response = await poppy.GET(request(discovery, { host, "x-forwarded-host": "other.test" }));
  assert.equal((await response.json()).organization.domain, host.toLowerCase());
  assert.deepEqual(await (await oauth.GET(request(metadata, { host }))).json(), {
    resource: "https://shop.example.test:8443",
    authorization_servers: [issuer],
  });
  for (const denied of ["example.test", `${host}:443`, "shop.example.test", ""]) {
    const res = await poppy.GET(
      request(discovery, { host: denied, "x-forwarded-host": host, "if-match": "*" }),
    );
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { statusCode: 404 });
  }
  assert.equal((await poppy.GET(new Request(`https://${host}${discovery}`))).status, 404);
});

test("lists browser and mediated scopes without replacing a localized full-access description", async () => {
  const browser = "poppy:browser-sign-in";
  const description = "Accès complet à votre compte";
  const web = { browser_session_endpoint: "https://example.test/join" };
  const { oauth } = handlers({
    organization,
    web,
    oauth: { issuer },
    extensions: {
      "mediated-sign-in": [
        { version: "1", fields: [{ name: "pin", label: "PIN", secret: true }], scopes: ["orders"] },
      ],
    },
  });
  const res = await oauth.GET(request(metadata));
  assert.deepEqual((await res.json()).scopes_supported, [browser, "orders"]);
  const { poppy } = handlers({
    organization,
    web: { ...web, unscoped: true },
    oauth: { issuer },
    auth: { scopes: { [browser]: description } },
  });
  const doc = await (await poppy.GET(request(discovery))).json();
  assert.equal(doc.auth.scopes[browser], description);
});

test("returns a clean 404 for explicitly mounted issuerless metadata, disabled sites and aliases", async () => {
  const { poppy, oauth } = handlers({ organization });
  for (const result of [
    oauth.GET(request(metadata, { "if-none-match": "*" })),
    handlers({ organization, enabled: false }).poppy.GET(request(discovery)),
    poppy.GET(request(discovery + "?preview=1")),
    poppy.GET(request(discovery + "?")),
    poppy.GET(request("/other")),
  ]) {
    const res = await result;
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { statusCode: 404 });
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
});

for (const [kind, path] of [
  ["poppy", discovery],
  ["oauth", metadata],
] as const) {
  test(`${kind} enforces methods, no-store and RFC 9110 preconditions`, async () => {
    const route = handlers({ organization, oauth: { issuer } })[kind];
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const) {
      const res = await route[method](request(path, { "if-match": "bad" }, method));
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "GET, HEAD");
    }
    for (const method of ["GET", "HEAD"] as const) {
      for (const [conditions, expected] of [
        [{ "if-match": "*" }, 200],
        [{ "if-none-match": '"unknown"' }, 200],
        [{ "if-none-match": "*" }, 304],
        [{ "if-match": '"unknown"', "if-none-match": "*" }, 412],
      ] as const) {
        const res = await route[method](request(path, conditions, method));
        assert.equal(res.status, expected);
        assert.equal(res.headers.get("vary"), "Host");
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(
          res.headers.get("content-type"),
          expected === 304 ? null : "application/json; charset=utf-8",
        );
        assert.equal(res.body === null, method === "HEAD" || expected === 304);
      }
    }
  });
}

const field = { name: "pin", label: "PIN", secret: true };
const signIn = { version: "1", fields: [field], scopes: ["orders"] };
const ucp = { type: "ucp", endpoint: "https://example.test/.well-known/ucp", description: "Shop" };
const agent = { protocols: [ucp] };
const extensions = { ucp: [{ version: "1" }] };
const mediated = (overrides: object) => ({
  oauth: { issuer },
  extensions: { "mediated-sign-in": [{ ...signIn, ...overrides }] },
});

test("publishes UCP Ask with its matching profile and version", async () => {
  const { poppy } = handlers({ organization, agent, extensions });
  const doc = await (await poppy.GET(request(discovery))).json();
  assert.deepEqual(doc.agent, agent);
  assert.deepEqual(doc.extensions, extensions);
});

for (const [name, options] of Object.entries({
  "string flag": { enabled: "false" },
  "unknown option": { api: [] },
  "unknown organization field": { organization: { ...organization, logo: "logo" } },
  "unknown web field": { web: { disable: true } },
  "unknown issuer field": { oauth: { issuer, client_secret: "invalid" } },
  "unknown auth field": { oauth: { issuer }, auth: { hints: {} } },
  "non-boolean hint": {
    oauth: { issuer },
    auth: { scope_hints: { read: { changes: "none", personal_data: 0 } } },
  },
  "mediated sign-in without issuer": { extensions: mediated({}).extensions },
  "mediated sign-in disabled": { ...mediated({}), oauth: { issuer, disabled: true } },
  "missing inputs": mediated({ fields: [] }),
  "missing scopes": mediated({ scopes: [] }),
  "invalid scope": mediated({ scopes: ["two words"] }),
  "reserved input": mediated({ fields: [{ ...field, name: "grant_type" }] }),
  "invalid input name": mediated({ fields: [{ ...field, name: "two words" }] }),
  "duplicate input": mediated({ fields: [field, field] }),
  "blank input label": mediated({ fields: [{ ...field, label: " " }] }),
  "non-boolean secret": mediated({ fields: [{ ...field, secret: "true" }] }),
  "UCP without extension": { agent },
  "UCP without version 1": { agent, extensions: { ucp: [{ version: "2" }] } },
  "UCP path": { extensions, agent: { protocols: [{ ...ucp, endpoint: `${ucp.endpoint}/` }] } },
  "UCP host": { extensions, agent, hosts: ["other.test"] },
  "UCP access": { extensions, agent: { protocols: [{ ...ucp, access: "session" }] } },
  "unknown extension name": { extensions: { custom: [{ version: "1" }] } },
  "duplicate extension": { extensions: { ucp: [...extensions.ucp, ...extensions.ucp] } },
  "operations without join": { extensions: { operations: [{ version: "3", endpoint: issuer }] } },
  "browser control without join": { extensions: { "browser-control": [{ version: "1" }] } },
  "undefined nested JSON": {
    extensions: { links: [{ version: "1", data: { missing: undefined } }] },
  },
  "equivalent version URLs": {
    supported_versions: {
      "0.3": "https://example.test/?q='",
      "0.4": "https://example.test/?q=%27",
    },
  },
})) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () => poppyPlugin({ organization, ...options } as PoppyOptions),
      PoppyConfigError,
    );
  });
}

test("refuses ambiguous authorities, conflicting sign-in declarations and lossy JSON", () => {
  const url = "https://example.test/api";
  for (const bad of [
    { hosts: [] },
    ...["999.1.2.3", "0177.0.0.1", "127.1", "0x7f.0.0.1", "example.test:443:443"].map((host) => ({
      hosts: [host],
    })),
    { oauth: { issuer: "https://example.test:443" } },
    { apis: [{ type: "mcp", url: `${url}#`, description: "Search" }] },
    { auth: { scopes: { orders: "Orders" } } },
    {
      oauth: { issuer },
      auth: { scope_hints: { read: { changes: "maybe", personal_data: true } } },
    },
    {
      oauth: { issuer, disabled: true },
      agent: {
        protocols: [{ type: "poppy", description: "Chat", endpoint: url, access: "signed_in" }],
      },
    },
    { supported_versions: { "0.4": "https://other.test/v0" } },
    { supported_versions: { "0.4": url, "0.3": "https://EXAMPLE.test/api" } },
    { supported_versions: { "01.0": url } },
    { extensions: { "example.test/data": [{ version: "1", extra: { toJSON: () => "bad" } }] } },
    { extensions: { "example.test/data": [{ version: "1", extra: [NaN] }] } },
  ])
    assert.throws(() => poppyPlugin({ organization, ...bad } as PoppyOptions), PoppyConfigError);
});
