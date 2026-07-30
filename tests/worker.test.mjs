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
