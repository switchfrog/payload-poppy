export function GET() {
  const issuer = `https://${process.env.TEST_HOST}`;
  return Response.json({
    issuer,
    protected_resources: [issuer],
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    revocation_endpoint: `${issuer}/revoke`,
    grant_types_supported: ["authorization_code", "refresh_token"],
  });
}
