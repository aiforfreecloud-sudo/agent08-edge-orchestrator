const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const MAX_BODY_BYTES = 32 * 1024;
const ALLOWED_COMPLEXITIES = new Set(["low", "medium", "high"]);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...extraHeaders } });
}

function corsHeaders(origin, env) {
  const allowed = env.ALLOWED_ORIGIN || "";
  if (!origin || !allowed || origin !== allowed) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type, x-agent-key",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    vary: "Origin",
  };
}

function withCors(response, origin, env) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(origin, env))) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

function timingSafeEqual(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  let result = 0;
  for (let index = 0; index < left.length; index += 1) result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return result === 0;
}

function bearerToken(request) {
  const header = request.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : request.headers.get("x-agent-key") || "";
}

async function authenticate(request, env) {
  const supplied = bearerToken(request);
  if (!supplied) return { ok: false, ownerId: null };
  if (env.AGENT_08_TOKEN && timingSafeEqual(supplied, env.AGENT_08_TOKEN)) return { ok: true, ownerId: "service-operator" };
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { ok: false, ownerId: null };
  try {
    const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${supplied}` },
    });
    if (!response.ok) return { ok: false, ownerId: null };
    const user = await response.json();
    return user?.id ? { ok: true, ownerId: user.id } : { ok: false, ownerId: null };
  } catch {
    return { ok: false, ownerId: null };
  }
}

function validateJob(body) {
  if (!body || typeof body !== "object") return "JSON object required";
  if (typeof body.task !== "string" || body.task.trim().length < 1 || body.task.length > 10000) return "task must be 1-10000 characters";
  if (typeof body.agent_id !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(body.agent_id)) return "agent_id is invalid";
  if (body.complexity !== undefined && !ALLOWED_COMPLEXITIES.has(body.complexity)) return "complexity must be low, medium, or high";
  return null;
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) throw new Error("request body too large");
  const body = await request.json();
  if (JSON.stringify(body).length > MAX_BODY_BYTES) throw new Error("request body too large");
  return body;
}

async function writeJob(env, job) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { persisted: false, reason: "supabase_not_configured" };
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/agent_jobs`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "content-type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(job),
  });
  if (!response.ok) throw new Error(`Supabase insert failed with ${response.status}`);
  return { persisted: true };
}

async function queueHighComplexity(env, body) {
  if (!env.N8N_WEBHOOK) return { queued: false, reason: "n8n_not_configured" };
  const response = await fetch(env.N8N_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`n8n webhook failed with ${response.status}`);
  return { queued: true };
}

async function latestHeartbeat(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { configured: false };
  const url = new URL(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/agent_heartbeats`);
  url.searchParams.set("select", "agent_id,last_seen,status,metadata");
  url.searchParams.set("order", "last_seen.desc");
  url.searchParams.set("limit", "1");
  const response = await fetch(url, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` } });
  if (!response.ok) throw new Error(`Supabase heartbeat read failed with ${response.status}`);
  const rows = await response.json();
  return { configured: true, heartbeat: rows[0] || null };
}

function loadOrchestrator() {
  return import("./orchestrator.js");
}

function loadGraphMemory() {
  return import("./graph-memory.js");
}

function orchestrationStream(orchestrator, env, body, ownerId) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      try {
        for await (const event of orchestrator.orchestrate(env, body.task.trim(), ownerId, body.skill_names || [])) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        }
      } catch {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", message: "orchestration_failed" })}\n\n`));
      } finally {
        controller.close();
      }
    },
  });
}

async function collectStream(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  const events = [];
  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = pending.split("\n\n");
    pending = blocks.pop() || "";
    for (const block of blocks) {
      const line = block.split("\n").find((item) => item.startsWith("data: "));
      if (line) events.push(JSON.parse(line.slice(6)));
    }
    if (done) break;
  }
  return events;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }), origin, env);

    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const heartbeat = await latestHeartbeat(env);
        return withCors(json({ service: "agent08-edge-orchestrator", status: "ok", checked_at: new Date().toISOString(), ...heartbeat }), origin, env);
      } catch (error) {
        return withCors(json({ service: "agent08-edge-orchestrator", status: "degraded", error: error.message }, 503), origin, env);
      }
    }

    if (url.pathname === "/delegate" && request.method === "POST") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      let body;
      try { body = await readJson(request); } catch (error) { return withCors(json({ error: error.message === "request body too large" ? error.message : "valid JSON required" }, 400), origin, env); }
      const validationError = validateJob(body);
      if (validationError) return withCors(json({ error: validationError }, 422), origin, env);
      const job = { agent_id: body.agent_id, task: body.task.trim(), complexity: body.complexity || "medium", status: "running", delegated_at: new Date().toISOString() };
      try {
        const persistence = await writeJob(env, job);
        const routing = job.complexity === "high" ? await queueHighComplexity(env, body) : { queued: false, reason: "edge_fast_path" };
        return withCors(json({ routed: job.complexity === "high" ? "n8n" : "edge", status: job.complexity === "high" && !routing.queued ? "accepted_without_queue" : "delegated", persistence, routing }), origin, env);
      } catch (error) {
        return withCors(json({ error: "delegation_failed", detail: error.message }, 502), origin, env);
      }
    }

    if (url.pathname === "/api/telemetry" && request.method === "GET") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      const orchestrator = await loadOrchestrator();
      return withCors(json(orchestrator.telemetrySnapshot()), origin, env);
    }

    if (url.pathname === "/api/orchestrate" && request.method === "POST") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      let body;
      try { body = await readJson(request); } catch (error) { return withCors(json({ error: error.message === "request body too large" ? error.message : "valid JSON required" }, 400), origin, env); }
      const orchestrator = await loadOrchestrator();
      const validationError = orchestrator.validateOrchestration(body);
      if (validationError) return withCors(json({ error: validationError }, 422), origin, env);
      const stream = orchestrationStream(orchestrator, env, body, auth.ownerId);
      if (url.searchParams.get("stream") === "1") {
        const headers = new Headers({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
        for (const [key, value] of Object.entries(corsHeaders(origin, env))) headers.set(key, value);
        return new Response(stream, { headers });
      }
      return withCors(json({ events: await collectStream(stream) }), origin, env);
    }

    if (url.pathname === "/api/graph" && request.method === "GET") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      const graph = await loadGraphMemory();
      try {
        const rawLimit = Number(url.searchParams.get("limit") || 100);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500) : 100;
        return withCors(json(await graph.readGraph(env, auth.ownerId, url.searchParams.get("q") || "", limit)), origin, env);
      } catch (error) {
        return withCors(json({ error: "graph_read_failed", detail: error.message }, 502), origin, env);
      }
    }

    if (url.pathname === "/api/graph/entity" && request.method === "POST") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      let body;
      try { body = await readJson(request); } catch (error) { return withCors(json({ error: error.message === "request body too large" ? error.message : "valid JSON required" }, 400), origin, env); }
      const graph = await loadGraphMemory();
      try {
        return withCors(json(await graph.upsertEntity(env, auth.ownerId, body)), origin, env);
      } catch (error) {
        return withCors(json({ error: "graph_write_failed", detail: error.message }, 502), origin, env);
      }
    }

    if (url.pathname === "/api/graph/relation" && request.method === "POST") {
      const auth = await authenticate(request, env);
      if (!auth.ok) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      let body;
      try { body = await readJson(request); } catch (error) { return withCors(json({ error: error.message === "request body too large" ? error.message : "valid JSON required" }, 400), origin, env); }
      const graph = await loadGraphMemory();
      try {
        return withCors(json(await graph.upsertRelation(env, auth.ownerId, body)), origin, env);
      } catch (error) {
        return withCors(json({ error: "graph_write_failed", detail: error.message }, 502), origin, env);
      }
    }

    return withCors(json({ service: "agent08-edge-orchestrator", endpoints: ["GET /health", "POST /delegate", "POST /api/orchestrate", "GET /api/telemetry", "GET /api/graph", "POST /api/graph/entity", "POST /api/graph/relation"] }), origin, env);
  },
};

export { authenticate, readJson, timingSafeEqual, validateJob };
