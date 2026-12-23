import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const archive = resolve(
  execFileSync("npm", ["pack", "--ignore-scripts", "--silent"], { encoding: "utf8" }).trim(),
);
execFileSync("publint", ["--strict", archive], { stdio: "inherit" });
execFileSync("attw", ["--profile", "esm-only", archive], { stdio: "inherit" });

const cwd = mkdtempSync(resolve(tmpdir(), "payload-consumer-"));
try {
  cpSync("fixture", cwd, { recursive: true });
  const env = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    PAYLOAD_TELEMETRY_DISABLED: "true",
    CONFORMANCE: resolve("../poppy-conformance/dist/cli.js"),
    NODE_EXTRA_CA_CERTS: resolve(cwd, "cert.pem"),
  };
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd, stdio: "ignore" },
  );
  const opts = { cwd, env, stdio: "inherit" } as const;
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      ...(process.env.POPPY_CORE ? [process.env.POPPY_CORE] : []),
      archive,
    ],
    opts,
  );
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], opts);
  for (const mode of ["none", "configured", "disabled", "owned"]) {
    execFileSync(process.execPath, ["check.ts"], { ...opts, env: { ...env, OAUTH_MODE: mode } });
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
