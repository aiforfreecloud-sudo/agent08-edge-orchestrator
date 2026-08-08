const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function restBase(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error("supabase_not_configured");
  return env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/";
}

function headers(env) {
  return { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`, "content-type": "application/json" };
}

async function request(env, path, init = {}) {
  const response = await fetch(restBase(env) + path, { ...init, headers: { ...headers(env), ...(init.headers || {}) } });
  if (!response.ok) throw new Error(`supabase_${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function requireText(value, field, max = 10000) {
  if (typeof value !== "string" || value.trim().length < 1 || value.length > max) throw new Error(`${field}_invalid`);
  return value.trim();
}

function ownerFilter(ownerId) {
  return `eq.${ownerId}`;
}

export async function readGraph(env, ownerId, query = "", limit = 100) {
  const params = new URLSearchParams({ owner_id: ownerFilter(ownerId), select: "id,name,entity_type,summary,metadata,created_at,updated_at", limit: String(limit) });
  const cleanQuery = query.trim().replaceAll("*", "");
  if (cleanQuery) params.set("name", `ilike.*${cleanQuery}*`);
  const entities = await request(env, `memory_entities?${params.toString()}`);
  const relationParams = new URLSearchParams({ owner_id: ownerFilter(ownerId), select: "id,from_entity_id,to_entity_id,relation_type,weight,metadata,created_at", limit: String(Math.min(limit * 4, 2000)) });
  const relations = await request(env, `memory_relations?${relationParams.toString()}`);
  return { entities, relations };
}

export async function upsertEntity(env, ownerId, body) {
  const entity = {
    owner_id: ownerId,
    name: requireText(body?.name, "name", 300),
    entity_type: typeof body?.entity_type === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(body.entity_type) ? body.entity_type : "concept",
    summary: typeof body?.summary === "string" ? body.summary.slice(0, 10000) : "",
    metadata: body?.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {},
    updated_at: new Date().toISOString(),
  };
  return request(env, "memory_entities?on_conflict=owner_id,name,entity_type", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify(entity) });
}

export async function upsertRelation(env, ownerId, body) {
  const from = requireText(body?.from_entity_id, "from_entity_id", 64);
  const to = requireText(body?.to_entity_id, "to_entity_id", 64);
  if (from === to) throw new Error("self_relation_invalid");
  const relationType = requireText(body?.relation_type, "relation_type", 64);
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(relationType)) throw new Error("relation_type_invalid");
  const weight = body?.weight === undefined ? 1 : Number(body.weight);
  if (!Number.isFinite(weight) || weight < 0 || weight > 1) throw new Error("weight_invalid");
  const relation = {
    owner_id: ownerId,
    from_entity_id: from,
    to_entity_id: to,
    relation_type: relationType,
    weight,
    metadata: body?.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {},
  };
  return request(env, "memory_relations?on_conflict=owner_id,from_entity_id,to_entity_id,relation_type", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify(relation) });
}
