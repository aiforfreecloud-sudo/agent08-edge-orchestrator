#!/usr/bin/env bash
set -euo pipefail

: "${CF_ACCOUNT_ID:?Set CF_ACCOUNT_ID to the Cloudflare account ID}"
: "${AGENT_CONFIG_ID_FILE:=.cloudflare/agent-config-id}"
: "${AGENT_CONFIG_PREVIEW_ID_FILE:=.cloudflare/agent-config-preview-id}"
: "${AGENT_CONFIG_NAME:=agent08-config}"
: "${AGENT_CONFIG_PREVIEW_NAME:=agent08-config-preview}"
: "${AGENT_ARTIFACT_BUCKET:=agent08-artifacts}"

mkdir -p "$(dirname "$AGENT_CONFIG_ID_FILE")"

create_kv_id() {
  local name="$1"
  local output
  output="$(wrangler kv namespace create "$name" --config wrangler.toml --account-id "$CF_ACCOUNT_ID")"
  printf '%s\n' "$output" >&2
  printf '%s\n' "$output" | sed -nE 's/.*id = "([^"]+)".*/\1/p' | tail -1
}

if [[ ! -s "$AGENT_CONFIG_ID_FILE" ]]; then
  create_kv_id "$AGENT_CONFIG_NAME" > "$AGENT_CONFIG_ID_FILE"
fi

if [[ ! -s "$AGENT_CONFIG_PREVIEW_ID_FILE" ]]; then
  create_kv_id "$AGENT_CONFIG_PREVIEW_NAME" > "$AGENT_CONFIG_PREVIEW_ID_FILE"
fi

if ! wrangler r2 bucket list --config wrangler.toml --account-id "$CF_ACCOUNT_ID" | grep -Fq '"name":"'"$AGENT_ARTIFACT_BUCKET"'"'; then
  wrangler r2 bucket create "$AGENT_ARTIFACT_BUCKET" --config wrangler.toml --account-id "$CF_ACCOUNT_ID"
fi

id=$(tr -d '[:space:]' < "$AGENT_CONFIG_ID_FILE")
preview_id=$(tr -d '[:space:]' < "$AGENT_CONFIG_PREVIEW_ID_FILE")
if [[ ! "$id" =~ ^[0-9a-fA-F-]{20,}$ || ! "$preview_id" =~ ^[0-9a-fA-F-]{20,}$ ]]; then
  echo "KV provisioning did not return valid namespace IDs" >&2
  exit 1
fi

cat > wrangler.generated.toml <<EOF
name = "agent08-edge-orchestrator"
main = "src/worker.js"
compatibility_date = "2026-07-31"
workers_dev = true

[vars]
ALLOWED_ORIGIN = ""

[[kv_namespaces]]
binding = "AGENT_CONFIG"
id = "$id"
preview_id = "$preview_id"

[[r2_buckets]]
binding = "AGENT_ARTIFACTS"
bucket_name = "$AGENT_ARTIFACT_BUCKET"

[observability]
enabled = true
EOF

chmod 600 "$AGENT_CONFIG_ID_FILE" "$AGENT_CONFIG_PREVIEW_ID_FILE" wrangler.generated.toml
printf 'Provisioned Agent 08 resources. Review wrangler.generated.toml, set ALLOWED_ORIGIN and secrets, then deploy.\n'
