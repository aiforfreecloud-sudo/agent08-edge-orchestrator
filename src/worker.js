const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const DEFAULT_ALLOWED_COMPLEXITIES = new Set(["low", "medium", "high"]);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

function corsHeaders(origin, env) {
  const allowed = env.ALLOWED_ORIGIN || "";
  if (!origin || !allowed || origin !== allowed) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type, x-agent-key",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "vary": "Origin",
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

function requireAgentAuth(request, env) {
  if (!env.AGENT_08_TOKEN) return false;
  const bearer = request.headers.get("authorization") || "";
  const supplied = bearer.startsWith("Bearer ") ? bearer.slice(7) : request.headers.get("x-agent-key");
  return timingSafeEqual(supplied, env.AGENT_08_TOKEN);
}

function validateJob(body) {
  if (!body || typeof body !== "object") return "JSON object required";
  if (typeof body.task !== "string" || body.task.trim().length < 1 || body.task.length > 10000) return "task must be 1-10000 characters";
  if (typeof body.agent_id !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(body.agent_id)) return "agent_id is invalid";
  if (body.complexity !== undefined && !DEFAULT_ALLOWED_COMPLEXITIES.has(body.complexity)) return "complexity must be low, medium, or high";
  return null;
}

async function writeJob(env, job) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { persisted: false, reason: "supabase_not_configured" };
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/agent_jobs`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      "content-type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(job),
  });
  if (!response.ok) throw new Error(`Supabase insert failed with ${response.status}`);
  return { persisted: true };
}

async function queueHighComplexity(env, body) {
  if (!env.N8N_WEBHOOK) return { queued: false, reason: "n8n_not_configured" };
  const response = await fetch(env.N8N_WEBHOOK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`n8n webhook failed with ${response.status}`);
  return { queued: true };
}

async function latestHeartbeat(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { configured: false };
  const url = new URL(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/agent_heartbeats`);
  url.searchParams.set("select", "agent_id,last_seen,status,metadata");
  url.searchParams.set("order", "last_seen.desc");
  url.searchParams.set("limit", "1");
  const response = await fetch(url, {
    headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` },
  });
  if (!response.ok) throw new Error(`Supabase heartbeat read failed with ${response.status}`);
  const rows = await response.json();
  return { configured: true, heartbeat: rows[0] || null };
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
      if (!requireAgentAuth(request, env)) return withCors(json({ error: "unauthorized" }, 401), origin, env);
      let body;
      try { body = await request.json(); } catch { return withCors(json({ error: "valid JSON required" }, 400), origin, env); }
      const validationError = validateJob(body);
      if (validationError) return withCors(json({ error: validationError }, 422), origin, env);
      const job = {
        agent_id: body.agent_id,
        task: body.task.trim(),
        complexity: body.complexity || "medium",
        status: "running",
        delegated_at: new Date().toISOString(),
      };
      try {
        const persistence = await writeJob(env, job);
        const routing = job.complexity === "high" ? await queueHighComplexity(env, body) : { queued: false, reason: "edge_fast_path" };
        return withCors(json({ routed: job.complexity === "high" ? "n8n" : "edge", status: job.complexity === "high" && !routing.queued ? "accepted_without_queue" : "delegated", persistence, routing }), origin, env);
      } catch (error) {
        return withCors(json({ error: "delegation_failed", detail: error.message }, 502), origin, env);
      }
    }
    return withCors(json({ service: "agent08-edge-orchestrator", endpoints: ["GET /health", "POST /delegate"] }), origin, env);
  },
};

export { validateJob, timingSafeEqual };
