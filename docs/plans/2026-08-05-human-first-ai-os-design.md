# Human-First AI OS implementation design

Date: 2026-08-05
Repository: `aiforfreecloud-sudo/agent08-edge-orchestrator`

## Scope

This change turns the existing Agent 08 safety-first Worker scaffold into the first deployable slice of the Human-First AI OS. It adds a six-stage orchestration contract, an authenticated streaming endpoint, telemetry, Supabase execution and vector-memory tables, a brutalist React/Vite operator console, and opt-in GitHub Actions deployment.

## Architecture

The browser uses Supabase Auth for user identity and sends only the short-lived access token to the Worker. The Worker verifies the configured orchestration token at this stage, validates task size, creates an execution log, and emits Server-Sent Events for Researcher, Architect, Builder, Auditor, Marketer, and Operator stages. The current stage is a deterministic provider-neutral scaffold: it reports routing and approval events without pretending that external models or irreversible actions have run. Provider calls can be added behind the `orchestrate` generator later.

Supabase service credentials remain Worker-only. Public and authenticated SQL grants are revoked for operational logs and memory embeddings; RLS policies are explicit for future user-scoped access. The vector table is provisioned with pgvector but does not claim that embeddings exist until an embedding provider and dimension are configured.

## Deployment and failure handling

The workflow always runs validation. Worker deployment and Supabase migration jobs are conditional on the requested repository secrets, so a public repository push cannot fail merely because external infrastructure is not provisioned. Missing bindings remain visible in `wrangler.toml`; placeholder IDs are not treated as live resources. The UI remains locked until Supabase Auth is configured and never receives service or provider keys.

## Verification

Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `bun run build`. Test unauthorised `/api/orchestrate` and `/api/telemetry` requests for `401`, then test an authorised low-complexity request with a local token. Deploy only after setting `AGENT_08_TOKEN`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, and `ALLOWED_ORIGIN` in the Worker environment and after applying both migrations.

## Rollback

Revert the commit to restore the prior Agent 08-only routes. Do not delete Supabase tables during an application rollback. If the new migration must be reversed, create a reviewed down migration after confirming no execution logs or memory rows need retention.
