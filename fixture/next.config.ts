import { withPayload } from "@payloadcms/next/withPayload";

export default withPayload({
  experimental: { cpus: 2 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Set-Cookie", value: "locale=en; Path=/; HttpOnly" },
          { key: "Cache-Control", value: "public, max-age=600" },
        ],
      },
      {
        source: "/.well-known/poppy.json",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/.well-known/oauth-protected-resource",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
});
