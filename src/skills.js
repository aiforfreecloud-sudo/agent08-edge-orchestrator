const BUILTIN_SKILLS = [
  {
    name: "search_memory",
    description: "Search the authenticated user's saved notes and indexed text memory.",
    handler_key: "search_memory",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Terms to search for" },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 5 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "save_memory",
    description: "Save a user-approved note or context item for later retrieval.",
    handler_key: "save_memory",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "Text to save" },
        source: { type: "string", description: "Origin label, such as chat or gmail" },
      },
      required: ["content"],
      additionalProperties: false,
    },
  },
  {
    name: "gmail_search",
    description: "Search Gmail through the configured private integration bridge.",
    handler_key: "gmail_search",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Gmail search query" },
        limit: { type: "integer", minimum: 1, maximum: 20, default: 10 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "compose_meta_prompt",
    description: "Create a clean text payload that can be copied into Meta AI or another chatbot.",
    handler_key: "compose_meta_prompt",
    parameters: {
      type: "object",
      properties: {
        objective: { type: "string", description: "The requested objective" },
        context: { type: "string", description: "Relevant context to include" },
        constraints: { type: "string", description: "Output constraints" },
      },
      required: ["objective"],
      additionalProperties: false,
    },
  },
];

function normaliseSkill(row) {
  if (!row || typeof row.name !== "string" || !/^[a-z][a-z0-9_-]{1,63}$/.test(row.name) || typeof row.description !== "string") return null;
  return {
    name: row.name,
    description: row.description,
    handler_key: row.handler_key || row.name,
    parameters: row.parameters && typeof row.parameters === "object" ? row.parameters : { type: "object", properties: {}, additionalProperties: false },
    is_enabled: row.is_enabled !== false,
  };
}

function builtinSkills() {
  return BUILTIN_SKILLS.map((skill) => ({ ...skill, parameters: { ...skill.parameters } }));
}

function mergeSkills(rows = []) {
  const merged = new Map(builtinSkills().map((skill) => [skill.name, skill]));
  for (const row of rows) {
    const skill = normaliseSkill(row);
    if (skill && skill.is_enabled) merged.set(skill.name, skill);
  }
  return [...merged.values()];
}

function toolSchemas(skills) {
  return skills.map((skill) => ({ type: "function", function: { name: skill.name, description: skill.description, parameters: skill.parameters } }));
}

function selectSkills(skills, names) {
  if (!Array.isArray(names) || names.length === 0) return skills;
  const requested = new Set(names);
  return skills.filter((skill) => requested.has(skill.name));
}

function clampText(value, max = 20000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

async function executeSkill(skill, args, env, ownerId) {
  const input = args && typeof args === "object" ? args : {};
  if (!skill) return { status: "error", error: "skill_not_registered" };
  if (skill.handler_key === "compose_meta_prompt") {
    const objective = clampText(input.objective, 8000);
    const context = clampText(input.context, 12000);
    const constraints = clampText(input.constraints, 4000);
    return { status: "success", text: ["OBJECTIVE:", objective, "", "CONTEXT:", context || "None supplied.", "", "CONSTRAINTS:", constraints || "Return a practical, verifiable result."].join("\n") };
  }
  if (skill.handler_key === "gmail_search") {
    if (!env.GMAIL_BRIDGE_URL) return { status: "unavailable", reason: "gmail_bridge_not_configured" };
    const response = await fetch(env.GMAIL_BRIDGE_URL, { method: "POST", headers: { "content-type": "application/json", ...(env.GMAIL_BRIDGE_TOKEN ? { authorization: `Bearer ${env.GMAIL_BRIDGE_TOKEN}` } : {}) }, body: JSON.stringify({ owner_id: ownerId, query: clampText(input.query, 500), limit: Math.min(Math.max(Number(input.limit) || 10, 1), 20) }) });
    if (!response.ok) return { status: "unavailable", reason: `gmail_bridge_${response.status}` };
    return { status: "success", data: await response.json() };
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return { status: "unavailable", reason: "supabase_not_configured" };
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  if (skill.handler_key === "search_memory") {
    const url = new URL(`${base}/rest/v1/memory_embeddings`);
    url.searchParams.set("select", "id,content,source_type,metadata,created_at");
    url.searchParams.set("owner_id", `eq.${ownerId}`);
    url.searchParams.set("content", `ilike.*${clampText(input.query, 200).replace(/[,*]/g, " ")}*`);
    url.searchParams.set("limit", String(Math.min(Math.max(Number(input.limit) || 5, 1), 20)));
    const response = await fetch(url, { headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` } });
    if (!response.ok) return { status: "unavailable", reason: `memory_search_${response.status}` };
    return { status: "success", results: await response.json() };
  }
  if (skill.handler_key === "save_memory") {
    const content = clampText(input.content, 20000);
    if (!content) return { status: "error", error: "content_required" };
    const response = await fetch(`${base}/rest/v1/memory_embeddings`, { method: "POST", headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ owner_id: ownerId, source_type: ["chat", "file", "gmail", "manual", "web"].includes(input.source) ? input.source : "manual", content }) });
    if (!response.ok) return { status: "unavailable", reason: `memory_save_${response.status}` };
    return { status: "success", saved: true, record: (await response.json())[0] || null };
  }
  return { status: "unavailable", reason: "handler_not_implemented" };
}

export { BUILTIN_SKILLS, builtinSkills, executeSkill, mergeSkills, normaliseSkill, selectSkills, toolSchemas };
