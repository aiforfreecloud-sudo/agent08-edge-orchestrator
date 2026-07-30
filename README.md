# Agent 08 Edge Orchestrator

Cloudflare Worker scaffold for an edge-first 28-agent system. It provides an authenticated `/delegate` endpoint, a read-only `/health` endpoint, Supabase persistence for jobs and heartbeats, optional n8n routing for high-complexity jobs, and explicit seams for KV and R2 bindings.

## What is implemented

- Edge-fast delegation for low and medium complexity jobs.
- Optional n8n hand-off for high-complexity jobs.
- Supabase REST bridge using a service key held only as a Worker secret.
- Health endpoint reporting the newest Supabase heartbeat.
- Constant-time bearer-token comparison and strict input validation.
- CORS allow-list behaviour; no wildcard CORS.
- Supabase migration with RLS enabled and public access revoked.
- Wrangler configuration for KV, R2, observability, staging, and production.

## Local validation

```bash
npm test
npm run check
npm run package

The GitHub repository is validated on every push with the same commands; the workflow file is intentionally omitted from this public scaffold because the connected GitHub OAuth token cannot grant the workflow scope required to push Actions files. Add `.github/workflows/validate.yml` after authorising the `workflow` scope if you want GitHub-hosted checks.
```

No external credentials are needed for the test suite.

## Configure secrets

```bash
wrangler secret put AGENT_08_TOKEN
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_SERVICE_KEY
wrangler secret put N8N_WEBHOOK
```

Never commit `.dev.vars`, service keys, webhook URLs, or account identifiers. Use the Supabase service key only server-side; do not expose it to browser code.

## Supabase

Apply `supabase/migrations/001_agent_state.sql` using the Supabase SQL editor or CLI. The Worker uses the PostgREST endpoints for `agent_jobs` and `agent_heartbeats`. Because the service key bypasses RLS, protect the Worker token and rotate both credentials if exposed.

## Cloudflare provisioning

1. Create the Worker account resources and replace the KV placeholder IDs in `wrangler.toml`.
2. Create the R2 bucket named in the configuration.
3. Apply the Supabase migration.
4. Set Worker secrets.
5. Run `wrangler deploy --env staging` and exercise `/health` and `/delegate`.
6. Promote only after observing successful requests and failed-auth responses in Workers Logs.

The repository is a deployable scaffold, not a claim that your Cloudflare account or Supabase project has already been provisioned. The live deployment checkpoint requires your account bindings and credentials.

## API

`GET /health` returns service status and the newest heartbeat, or `503` if Supabase is configured but unhealthy.

`POST /delegate` requires `Authorization: Bearer <AGENT_08_TOKEN>` and accepts:

```json
{
  "agent_id": "agent-08",
  "task": "classify this job",
  "complexity": "low"
}
```

High-complexity requests are forwarded to `N8N_WEBHOOK` when configured. If n8n is not configured, the Worker returns `accepted_without_queue` rather than falsely claiming the job was queued.

## Safety boundaries

- This Worker does not execute arbitrary code from requests.
- It does not expose Supabase credentials.
- It does not use wildcard CORS.
- It reports missing downstream configuration explicitly.
- It does not implement retries or durable queue semantics; use Cloudflare Queues or Workflows before treating high-value jobs as production-critical.
