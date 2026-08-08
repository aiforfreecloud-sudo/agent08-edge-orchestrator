import test from "node:test";
import assert from "node:assert/strict";
import worker, { timingSafeEqual, validateJob } from "../src/worker.js";

test("validates delegation payloads", () => {
  assert.equal(validateJob({ agent_id: "agent-08", task: "classify", complexity: "low" }), null);
  assert.match(validateJob({ agent_id: "bad id", task: "x" }), /agent_id/);
  assert.match(validateJob({ agent_id: "agent-08", task: "", complexity: "low" }), /task/);
});

test("compares tokens without accepting different lengths", () => {
  assert.equal(timingSafeEqual("abc", "abc"), true);
  assert.equal(timingSafeEqual("abc", "abd"), false);
  assert.equal(timingSafeEqual("abc", "ab"), false);
});

test("rejects unauthorised delegation", async () => {
  const response = await worker.fetch(new Request("https://example.test/delegate", { method: "POST", body: JSON.stringify({ agent_id: "agent-08", task: "x" }) }), { AGENT_08_TOKEN: "secret" });
  assert.equal(response.status, 401);
});

test("accepts low-complexity edge delegation without external services", async () => {
  const response = await worker.fetch(new Request("https://example.test/delegate", { method: "POST", headers: { authorization: "Bearer secret" }, body: JSON.stringify({ agent_id: "agent-08", task: "classify", complexity: "low" }) }), { AGENT_08_TOKEN: "secret" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.routed, "edge");
  assert.equal(body.persistence.persisted, false);
});

test("protects orchestration and telemetry endpoints", async () => {
  const telemetry = await worker.fetch(new Request("https://example.test/api/telemetry"), { AGENT_08_TOKEN: "secret" });
  assert.equal(telemetry.status, 401);
  const orchestration = await worker.fetch(new Request("https://example.test/api/orchestrate", { method: "POST", body: JSON.stringify({ task: "x" }) }), { AGENT_08_TOKEN: "secret" });
  assert.equal(orchestration.status, 401);
});

test("streams six deterministic stages with the server token", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/orchestrate?stream=1", { method: "POST", headers: { authorization: "Bearer secret" }, body: JSON.stringify({ task: "classify" }) }), { AGENT_08_TOKEN: "secret" });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /RESEARCHER/);
  assert.match(text, /OPERATOR/);
});

test("accepts Supabase JWT authentication and scopes the owner", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.match(String(input), /\/auth\/v1\/user$/);
    return new Response(JSON.stringify({ id: "user-123" }), { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://example.test/api/telemetry", { headers: { authorization: "Bearer jwt-token" } }), { SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_KEY: "service-key" });
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects unauthorised graph access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/graph"), { AGENT_08_TOKEN: "secret" });
  assert.equal(response.status, 401);
});

test("bounds graph query limits before reaching storage", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const expectedLimit = url.pathname.endsWith("memory_entities") ? "500" : "2000";
    assert.equal(url.searchParams.get("limit"), expectedLimit);
    assert.match(url.searchParams.get("owner_id"), /^eq\./);
    return new Response("[]", { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://example.test/api/graph?limit=9999", { headers: { authorization: "Bearer secret" } }), { AGENT_08_TOKEN: "secret", SUPABASE_URL: "https://project.supabase.co", SUPABASE_SERVICE_KEY: "service-key" });
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
