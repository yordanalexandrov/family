#!/usr/bin/env bash
# PROTOTYPE: what a chat sees before sign-in. Reads public metadata only, registers no client.
# Prints no team domain or AUD; `probe.sh --env` prints the server's env instead (do not paste it in the repo).
set -euo pipefail
host="${MCP_HOST:-mcp.yo-po.eu}"
meta=$(curl -sS "https://$host/.well-known/cloudflare-access-protected-resource/mcp")
as=$(jq -r '.authorization_servers[0]' <<<"$meta")

if [ "${1:-}" = --env ]; then
  aud=$(curl -sS -o /dev/null -w '%{redirect_url}' -H 'Accept: text/html' -A 'Mozilla/5.0' "https://$host/" |
    grep -oP '[?&]kid=\K[0-9a-f]+')
  printf 'MCP_TEAM_DOMAIN=https://%s\nMCP_AUD=%s\n' "$(jq -r .team_domain <<<"$meta")" "$aud"
  exit
fi

echo '== POST /mcp without a token: want 401 and WWW-Authenticate with resource_metadata'
curl -sS -o /dev/null -D - -X POST -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' -d '{}' "https://$host/mcp" |
  grep -iE '^(HTTP|www-authenticate|cf-mitigated)' || true
echo '== protected resource: want "oauth" in authentication_methods'
jq '{resource, methods: [.authentication_methods[]? | (.name? // .)]}' <<<"$meta"
echo '== authorization server: want S256 and a registration endpoint'
for base in "https://$host" "$as"; do
  curl -sS "$base/.well-known/oauth-authorization-server" |
    jq '{dcr: has("registration_endpoint"), pkce: .code_challenge_methods_supported, auth: .token_endpoint_auth_methods_supported, grants: .grant_types_supported, scopes: .scopes_supported, cimd: .client_id_metadata_document_supported, iss: .authorization_response_iss_parameter_supported}' 2>/dev/null && break
done || echo 'no metadata: Managed OAuth is off'
