# Human-First AI OS deployment

This repository now contains the white-label frontend, the Agent 08 edge worker, Supabase migrations, and a guarded GitHub Actions workflow. The workflow validates every push. Live deployment is manual and opt-in: set the relevant repository variables before selecting **Run workflow**.

## 1. Supabase

1. Create or select the project owned by the authorised account.
2. Apply `supabase/migrations/001_agent_state.sql`, then `002_human_first_ai_os.sql` in order.
3. Confirm the `vector` extension is available before applying migration 002.
4. Keep the service key server-side only. It is not a `VITE_*` value and must never be put in frontend code, browser storage, or chat prompts.
5. Confirm RLS is enabled on every table and test two different authenticated users.

## 2. Cloudflare Worker

Authenticate Wrangler, then run `CF_ACCOUNT_ID=... ./scripts/provision-cloudflare.sh`. The script creates the KV namespaces and R2 bucket idempotently and writes the ignored `wrangler.generated.toml`. Review that file, set `ALLOWED_ORIGIN` to the exact frontend origin, and deploy staging with:

```bash
wrangler deploy --config wrangler.generated.toml --env staging
```

Set secrets on the target Worker, server-side only:

```bash
wrangler secret put AGENT_08_TOKEN
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_SERVICE_KEY
wrangler secret put N8N_WEBHOOK
```

`N8N_WEBHOOK` is optional. Do not put `SUPABASE_SERVICE_KEY`, OpenRouter keys, Groq keys, Anthropic keys, Stripe secrets, or Cloudflare API tokens in the repository.

Set `ALLOWED_ORIGIN` to the exact frontend origin, including scheme and port where applicable. Do not use `*`.

## 3. Frontend

The client uses Supabase Auth with public build-time variables supplied by the deployment environment. Do not commit real values:

```text
VITE_SUPABASE_URL=<your Supabase project URL>
VITE_SUPABASE_ANON_KEY=<public anon key>
VITE_ORCHESTRATOR_URL=<your provisioned Worker URL>
```

The anon key is designed for RLS-protected browser use. It is not a substitute for the service key. The frontend never receives provider credentials.

## 4. GitHub Actions

Add these repository secrets under **Settings → Secrets and variables → Actions**:

- `CF_API_TOKEN`: scoped to Workers Scripts and Pages deployment for the target account.
- `CF_ACCOUNT_ID`: Cloudflare account ID.

Add these repository variables:

- `DEPLOY_CLOUDFLARE=true` only when the Worker bindings and secrets are provisioned.
- `DEPLOY_PAGES=true` only when the Pages project exists.
- `CLOUDFLARE_PAGES_PROJECT`: Pages project name.
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ORCHESTRATOR_URL`.

Pushes and pull requests run validation. A deployment only runs from `workflow_dispatch`, after validation, and only when the corresponding variable is explicitly `true`. This prevents a normal commit from deploying an unconfigured stack.

## 5. Verification

Unauthorised Worker delegation must return `401`. Health may remain public, but it must not expose secrets or private user data. Verify:

```bash
curl -i -X POST "$WORKER_URL/delegate" \
  -H 'content-type: application/json' \
  -d '{"agent_id":"agent-08","task":"probe"}'

curl -i "$WORKER_URL/health"
```

Then test an authorised request using a server-side token, check Supabase ownership with two users, and verify the Pages UI can sign in without exposing service credentials.

## 6. Rollback

Disable the deployment variables, revert to the last known-good commit, and redeploy the previous Worker/Pages artefacts. Rotate `AGENT_08_TOKEN` and any provider credentials if they were exposed. Never solve a failed deployment by disabling RLS or making CORS wildcarded.
