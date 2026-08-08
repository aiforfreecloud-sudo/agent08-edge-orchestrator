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
- Hermes-compatible owner-scoped memory graph endpoints for entities, relations, and bounded graph reads.
- Wrangler configuration for KV, R2, observability, staging, and production.

## Local validation

```bash
npm test
npm run check
npm run package

The GitHub repository is validated on every push with the same commands. The deployment job remains conditional until Cloudflare and Supabase repository secrets are configured.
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

1. Authenticate Wrangler with `wrangler login` or provide a narrowly scoped `CLOUDFLARE_API_TOKEN` and `CF_ACCOUNT_ID`.
2. Run `CF_ACCOUNT_ID=... ./scripts/provision-cloudflare.sh`. The script creates the KV namespaces and R2 bucket idempotently and writes a local, ignored `wrangler.generated.toml`.
3. Review `wrangler.generated.toml`, set the exact `ALLOWED_ORIGIN`, and deploy staging with `wrangler deploy --config wrangler.generated.toml --env staging`.
4. Set Worker secrets with `wrangler secret put --config wrangler.generated.toml AGENT_08_TOKEN` and the Supabase secrets.
5. Apply the Supabase migrations in order, including `003_hermes_memory_graph.sql` for owner-scoped Hermes graph projection.
6. Exercise `/health`, `/delegate`, `/api/graph`, and failed-auth cases before production.
7. Promote only after observing successful requests and failed-auth responses in Workers Logs.

The committed `wrangler.toml` deliberately contains no fake KV IDs and is not itself a production deployment configuration. The generated file is local and ignored because account resource IDs are deployment-specific. CI/CD is included in `.github/workflows/deploy.yml` and requires repository secrets plus provisioned bindings; it does not bypass provisioning.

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

`GET /api/graph?q=<optional-name>&limit=<1-500>` requires the same bearer authentication and returns only the authenticated owner's entities and relations. `POST /api/graph/entity` accepts `{ "name": "...", "entity_type": "concept", "summary": "...", "metadata": {} }`. `POST /api/graph/relation` accepts `{ "from_entity_id": "...", "to_entity_id": "...", "relation_type": "supports", "weight": 1, "metadata": {} }`. The endpoints are designed as a narrow bridge for Hermes memory/wiki indexing: Hermes remains the local memory owner, while this Worker provides an authenticated, tenant-scoped graph projection.

## Safety boundaries

- This Worker does not execute arbitrary code from requests.
- It does not expose Supabase credentials.
- It does not use wildcard CORS.
- It reports missing downstream configuration explicitly.
- It does not implement retries or durable queue semantics; use Cloudflare Queues or Workflows before treating high-value jobs as production-critical.
