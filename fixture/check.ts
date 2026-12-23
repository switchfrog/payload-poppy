import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import next from "next";

const mode = process.env.OAUTH_MODE;
const hostname = "127.0.0.1";
const app = next({ dev: false, hostname });
const handle = app.getRequestHandler();
const http = createServer(handle);
const https = createSecureServer(
  { key: readFileSync("key.pem"), cert: readFileSync("cert.pem") },
  handle,
);

try {
  await Promise.all([http, https].map((server) => once(server.listen(0, hostname), "listening")));
  const origin = `http://${hostname}:${(http.address() as AddressInfo).port}`;
  const host = `${hostname}:${(https.address() as AddressInfo).port}`;
  process.env.TEST_HOST = host;
  await app.prepare();
  const discovery = `https://${host}/.well-known/poppy.json`;
  const metadata = `https://${host}/.well-known/oauth-protected-resource`;
  for (const url of mode === "owned" ? [discovery] : [discovery, metadata]) {
    const res = await fetch(url);
    assert.equal(res.status, url === metadata && mode === "none" ? 404 : 200);
    assert.match(res.headers.get("set-cookie") ?? "", /locale=en/);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("vary") ?? "", /\bHost\b/i);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
  if (mode === "owned") {
    assert.equal(await (await fetch(metadata)).text(), "owned");
    const head = await fetch(metadata, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
    const fallback = await fetch(`${origin}/about`);
    assert.equal(fallback.headers.get("cache-control"), "public, max-age=600");
    assert.equal(await fallback.text(), "site fallback");
    assert.deepEqual(await (await fetch(`${origin}/api/health`)).json(), { ok: true });
    const get = (headers: Record<string, string>) => fetch(discovery, { headers });
    assert.equal((await get({ "If-Match": "*" })).status, 200);
    assert.equal((await get({ "If-None-Match": "*" })).status, 304);
    assert.equal((await get({ "If-Match": '"missing"', "If-None-Match": "*" })).status, 412);
    for (const method of ["OPTIONS", "POST", "PATCH", "PUT", "DELETE"]) {
      const res = await fetch(discovery, { method });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "GET, HEAD");
    }
    console.log("App-owned OAuth, catch-all, Payload REST, cookies and methods passed");
  } else {
    const cli = process.env.CONFORMANCE!;
    const oauth = ["--oauth", mode!];
    if (mode !== "none") oauth.push("--issuer", `https://${host}`);
    for (const url of [origin, `https://${host}`]) {
      const args = [
        cli,
        "--url",
        url,
        "--host",
        host,
        "--allow-host",
        "www.example.test",
        "--allow-host",
        "shop.example.test:8443",
        ...oauth,
      ];
      const { stdout } = await promisify(execFile)(process.execPath, args);
      console.log(`${url} ${mode}: ${stdout.trim()}`);
    }
    if (process.env.POPPY_VALIDATOR) {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [cli, "--url", `https://${host}`, ...oauth, "--run-official-validator", "--json"],
        { env: { ...process.env, POPPY_VALIDATOR_ALLOW_PRIVATE: "1" } },
      );
      console.log("Official validator:", JSON.parse(stdout).checks.at(-1).summary);
    }
  }
} catch (error) {
  // Next logs uncaught exceptions without setting a failing exit code.
  console.error(error);
  process.exitCode = 1;
} finally {
  http.close();
  https.close();
  await app.close();
}
