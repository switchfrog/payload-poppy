import type { Plugin, SanitizedConfig } from "payload";
import {
  createPoppy,
  discoveryPath,
  metadataPath,
  type Poppy,
  type PoppyOptions,
} from "poppy-core";

export type { PoppyOptions } from "poppy-core";

const key = "payload-poppy";

/** Compile public documents once, without adding routes under Payload's API prefix. */
export function poppyPlugin(options: PoppyOptions): Plugin {
  // Payload lists browser and mediated sign-in scopes even without custom descriptions.
  const { auth = options.oauth || options.supabaseUrl ? {} : undefined, manageOAuthRoute = true } =
    options;
  const { respond } = createPoppy({ ...options, auth, manageOAuthRoute });
  return (config) => {
    if (config.custom && key in config.custom)
      throw new TypeError("[payload-poppy] Already registered in config.custom");
    return { ...config, custom: { ...config.custom, [key]: respond } };
  };
}

/** Export each route's methods from its own Next.js route.ts. */
export function createPoppyHandlers(config: SanitizedConfig | Promise<SanitizedConfig>) {
  function route(path: string) {
    async function handle(request: Request) {
      const respond: Poppy["respond"] | undefined = (await config).custom?.[key];
      if (typeof respond !== "function")
        throw new TypeError("[payload-poppy] Add poppyPlugin to your Payload config first");
      // URL.search loses an empty query delimiter, which still makes this a different URL.
      const canonical = !request.url.includes("?") && new URL(request.url).pathname === path;
      const { headers, method } = request;
      const result = respond({
        path,
        method,
        // Next builds the URL from internal or forwarded addresses; only Host selects a tenant.
        host: canonical ? headers.get("host") : null,
        ifMatch: headers.get("if-match"),
        ifNoneMatch: headers.get("if-none-match"),
      });
      if (!result) throw new TypeError("[payload-poppy] Remove the unmanaged OAuth route");
      if (result.status === 304) delete result.headers["Content-Type"];
      const body =
        result.body && result.status >= 400
          ? JSON.stringify({ statusCode: result.status })
          : result.body;
      return new Response(body, result);
    }
    // Next synthesizes OPTIONS and 405 responses without the discovery headers.
    return {
      GET: handle,
      HEAD: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
      OPTIONS: handle,
    };
  }
  return { poppy: route(discoveryPath), oauth: route(metadataPath) };
}
