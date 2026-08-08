create extension if not exists vector;

create table if not exists public.agent_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  display_name text not null check (char_length(display_name) between 1 and 160),
  role text not null check (role in ('researcher', 'architect', 'builder', 'auditor', 'marketer', 'operator')),
  model_policy jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (owner_id, slug)
);

create table if not exists public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Untitled session' check (char_length(title) between 1 and 200),
  status text not null default 'active' check (status in ('active', 'paused', 'complete', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.agent_sessions(id) on delete cascade,
  role text not null check (role in ('system', 'user', 'assistant', 'tool')),
  content text not null check (char_length(content) between 1 and 50000),
  agent_role text check (agent_role in ('researcher', 'architect', 'builder', 'auditor', 'marketer', 'operator')),
  created_at timestamptz not null default now()
);

create table if not exists public.execution_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid references public.agent_sessions(id) on delete cascade,
  agent_role text check (agent_role in ('researcher', 'architect', 'builder', 'auditor', 'marketer', 'operator')),
  event_type text not null check (event_type in ('queued', 'started', 'stage', 'approval_required', 'completed', 'failed')),
  message text not null check (char_length(message) between 1 and 20000),
  model text,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  estimated_cost_usd numeric(12, 6) not null default 0 check (estimated_cost_usd >= 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.memory_embeddings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null check (source_type in ('chat', 'file', 'gmail', 'manual', 'web')),
  source_ref text,
  content text not null check (char_length(content) between 1 and 50000),
  embedding vector(1536),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_skills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  name text not null check (name ~ '^[a-z][a-z0-9_-]{1,63}$'),
  description text not null check (char_length(description) between 1 and 2000),
  handler_key text not null check (handler_key ~ '^[a-z][a-z0-9_-]{1,63}$'),
  parameters jsonb not null default '{"type":"object","properties":{},"additionalProperties":false}'::jsonb,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  unique (owner_id, name)
);

create index if not exists agent_profiles_owner_idx on public.agent_profiles (owner_id);
create index if not exists agent_sessions_owner_updated_idx on public.agent_sessions (owner_id, updated_at desc);
create index if not exists chat_history_owner_session_idx on public.chat_history (owner_id, session_id, created_at);
create index if not exists execution_logs_owner_created_idx on public.execution_logs (owner_id, created_at desc);
create index if not exists memory_embeddings_owner_idx on public.memory_embeddings (owner_id, created_at desc);
create index if not exists agent_skills_owner_enabled_idx on public.agent_skills (owner_id, is_enabled);

alter table public.agent_profiles enable row level security;
alter table public.agent_sessions enable row level security;
alter table public.chat_history enable row level security;
alter table public.execution_logs enable row level security;
alter table public.memory_embeddings enable row level security;
alter table public.agent_skills enable row level security;

revoke all on public.agent_profiles, public.agent_sessions, public.chat_history, public.execution_logs, public.memory_embeddings, public.agent_skills from anon;
grant select, insert, update, delete on public.agent_profiles, public.agent_sessions, public.chat_history, public.execution_logs, public.memory_embeddings, public.agent_skills to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['agent_profiles', 'agent_sessions', 'chat_history', 'execution_logs', 'memory_embeddings', 'agent_skills'] loop
    execute format('drop policy if exists %I on public.%I', table_name || '_owner_select', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_owner_insert', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_owner_update', table_name);
    execute format('drop policy if exists %I on public.%I', table_name || '_owner_delete', table_name);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()))', table_name || '_owner_select', table_name);
    execute format('create policy %I on public.%I for insert to authenticated with check (owner_id = (select auth.uid()))', table_name || '_owner_insert', table_name);
    execute format('create policy %I on public.%I for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()))', table_name || '_owner_update', table_name);
    execute format('create policy %I on public.%I for delete to authenticated using (owner_id = (select auth.uid()))', table_name || '_owner_delete', table_name);
  end loop;
end $$;

create index if not exists memory_embeddings_vector_idx on public.memory_embeddings using hnsw (embedding vector_cosine_ops);

create or replace function public.match_memory(
  query_embedding vector(1536),
  match_threshold float,
  match_count int
)
returns table (id uuid, content text, source_type text, source_ref text, metadata jsonb, similarity float)
language sql
security invoker
stable
set search_path = public
as $$
  select m.id, m.content, m.source_type, m.source_ref, m.metadata, 1 - (m.embedding <=> query_embedding) as similarity
  from public.memory_embeddings m
  where m.owner_id = (select auth.uid())
    and m.embedding is not null
    and 1 - (m.embedding <=> query_embedding) >= match_threshold
  order by m.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 100);
$$;

revoke all on function public.match_memory(vector(1536), float, int) from public, anon;
grant execute on function public.match_memory(vector(1536), float, int) to authenticated;
