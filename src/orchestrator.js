import { builtinSkills, executeSkill, mergeSkills, selectSkills, toolSchemas } from "./skills.js";

const AGENT_STAGES = [
  { name: "RESEARCHER", role: "source mapping", colour: "#00ff66" },
  { name: "ARCHITECT", role: "plan synthesis", colour: "#00e5ff" },
  { name: "BUILDER", role: "implementation", colour: "#ffd166" },
  { name: "AUDITOR", role: "risk gate", colour: "#ff6b6b" },
  { name: "MARKETER", role: "positioning", colour: "#b892ff" },
  { name: "OPERATOR", role: "execution", colour: "#4dd4ac" },
];
const MODEL_CHAIN = ["cloudflare", "openrouter", "groq", "anthropic"];
const BUILTIN_SKILL_NAMES = builtinSkills().map((skill) => skill.name);
let requestCount = 0;

function validateOrchestration(body) {
  if (!body || typeof body !== "object") return "JSON object required";
  if (typeof body.task !== "string" || body.task.trim().length < 1 || body.task.length > 12000) return "task must be 1-12000 characters";
  if (body.skill_names !== undefined && (!Array.isArray(body.skill_names) || body.skill_names.some((name) => typeof name !== "string" || !BUILTIN_SKILL_NAMES.includes(name)))) return "skill_names contains an unsupported skill";
  return null;
}

function modelLabel(env, provider) {
  if (provider === "cloudflare") return env.AI_MODEL || "@cf/meta/llama-3.3-70b-instruct";
  if (provider === "openrouter") return env.OPENROUTER_MODEL || "openai/gpt-oss-120b";
  if (provider === "groq") return env.GROQ_MODEL || "llama-3.3-70b-versatile";
  return env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514";
}

function hasProvider(env, provider) {
  if (provider === "cloudflare") return Boolean(env.AI);
  if (provider === "openrouter") return Boolean(env.OPENROUTER_API_KEY);
  if (provider === "groq") return Boolean(env.GROQ_API_KEY);
  return Boolean(env.ANTHROPIC_API_KEY);
}

async function loadDynamicSkills(env, ownerId) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return builtinSkills();
  const url = new URL(`${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/agent_skills`);
  url.searchParams.set("select", "name,description,handler_key,parameters,is_enabled");
  url.searchParams.set("is_enabled", "eq.true");
  const ownerFilter = encodeURIComponent(`(owner_id.is.null,owner_id.eq.${ownerId})`);
  url.searchParams.set("or", ownerFilter);
  try {
    const response = await fetch(url, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` } });
    return response.ok ? mergeSkills(await response.json()) : builtinSkills();
  } catch {
    return builtinSkills();
  }
}

async function runProvider(env, provider, messages, tools) {
  if (provider === "cloudflare") {
    const result = await env.AI.run(modelLabel(env, provider), { messages, tools });
    return { text: result.response || result.output_text || "", tool_calls: result.tool_calls || [] };
  }
  const endpoints = { openrouter: "https://openrouter.ai/api/v1/chat/completions", groq: "https://api.groq.com/openai/v1/chat/completions", anthropic: "https://api.anthropic.com/v1/messages" };
  const headers = { "content-type": "application/json" };
  if (provider === "anthropic") {
    headers["x-api-key"] = env.ANTHROPIC_API_KEY;
    headers["anthropic-version"] = "2023-06-01";
  } else headers.authorization = `Bearer ${provider === "openrouter" ? env.OPENROUTER_API_KEY : env.GROQ_API_KEY}`;
  const payload = provider === "anthropic"
    ? { model: modelLabel(env, provider), max_tokens: 1200, system: messages.find((message) => message.role === "system")?.content || "", messages: messages.filter((message) => message.role !== "system") }
    : { model: modelLabel(env, provider), messages, tools, temperature: 0.2, max_tokens: 1200 };
  const response = await fetch(endpoints[provider], { method: "POST", headers, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error(`${provider} returned ${response.status}`);
  const data = await response.json();
  if (provider === "anthropic") return { text: data.content?.map((part) => part.text || "").join("") || "", tool_calls: [] };
  return { text: data.choices?.[0]?.message?.content || "", tool_calls: data.choices?.[0]?.message?.tool_calls || [] };
}

async function executeStage(env, stage, task, previous, tools, skills, ownerId) {
  const system = `You are the ${stage.name} agent in a human-approved orchestration pipeline. Role: ${stage.role}. Do not claim external actions were completed. Return concise, actionable work for the next stage.`;
  const messages = [{ role: "system", content: system }, { role: "user", content: `Task: ${task}\nPrevious stage output:\n${previous || "none"}` }];
  const provider = MODEL_CHAIN.find((candidate) => hasProvider(env, candidate));
  if (!provider) return { provider: "none", model: "unconfigured", output: `${stage.name} staged: configure a model provider to execute inference.`, tool_calls: [] };
  try {
    const result = await runProvider(env, provider, messages, tools);
    const calls = result.tool_calls || [];
    const skillEvents = [];
    for (const call of calls.slice(0, 3)) {
      const functionCall = call.function || call;
      let args = {};
      try { args = typeof functionCall.arguments === "string" ? JSON.parse(functionCall.arguments) : functionCall.arguments || {}; } catch { args = {}; }
      const skill = skills.find((candidate) => candidate.name === functionCall.name);
      const resultData = await executeSkill(skill, args, env, ownerId);
      skillEvents.push({ name: functionCall.name, result: resultData });
    }
    return { provider, model: modelLabel(env, provider), output: result.text || `${stage.name} completed without text output.`, tool_calls: calls, skillEvents };
  } catch (error) {
    return { provider, model: modelLabel(env, provider), output: `${stage.name} provider failed safely: ${error.message}`, tool_calls: [], skillEvents: [] };
  }
}

async function* orchestrate(env, task, ownerId = "authenticated-operator", skillNames = []) {
  requestCount += 1;
  const skills = selectSkills(await loadDynamicSkills(env, ownerId), skillNames);
  const tools = toolSchemas(skills);
  yield { type: "skills", skills: skills.map((skill) => skill.name), owner_id: ownerId, message: `Skills loaded: ${skills.map((skill) => skill.name).join(", ") || "none"}` };
  let previous = "";
  for (const stage of AGENT_STAGES) {
    yield { type: "stage", agent: stage.name, message: `${stage.name} / ${stage.role}`, skills: skills.map((skill) => skill.name) };
    const result = await executeStage(env, stage, task, previous, tools, skills, ownerId);
    previous = result.output;
    for (const skill of result.skillEvents || []) yield { type: "skill", agent: stage.name, skill };
    yield { type: "result", agent: stage.name, provider: result.provider, model: result.model, message: result.output, tool_calls: result.tool_calls || [] };
  }
}

function telemetrySnapshot() {
  return { service: "human-first-ai-os", status: "ready", requests: requestCount, stages: AGENT_STAGES.map(({ name, role }) => ({ name, role })), skills: BUILTIN_SKILL_NAMES, model_path: ["cloudflare-ai", "openrouter", "groq", "anthropic"], cost_mode: "quota-aware" };
}

export { AGENT_STAGES, MODEL_CHAIN, orchestrate, telemetrySnapshot, validateOrchestration };
