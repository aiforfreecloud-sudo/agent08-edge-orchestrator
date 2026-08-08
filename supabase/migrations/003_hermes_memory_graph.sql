create table if not exists public.memory_entities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 300),
  entity_type text not null default 'concept' check (entity_type ~ '^[a-z][a-z0-9_-]{0,63}$'),
  summary text not null default '' check (char_length(summary) <= 10000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, name, entity_type)
);

create table if not exists public.memory_relations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  from_entity_id uuid not null references public.memory_entities(id) on delete cascade,
  to_entity_id uuid not null references public.memory_entities(id) on delete cascade,
  relation_type text not null check (relation_type ~ '^[a-z][a-z0-9_-]{0,63}$'),
  weight numeric not null default 1 check (weight >= 0 and weight <= 1),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (owner_id, from_entity_id, to_entity_id, relation_type)
);

create index if not exists memory_entities_owner_name_idx on public.memory_entities (owner_id, name);
create index if not exists memory_entities_owner_updated_idx on public.memory_entities (owner_id, updated_at desc);
create index if not exists memory_relations_owner_idx on public.memory_relations (owner_id, created_at desc);
create index if not exists memory_relations_from_idx on public.memory_relations (owner_id, from_entity_id);
create index if not exists memory_relations_to_idx on public.memory_relations (owner_id, to_entity_id);

alter table public.memory_entities enable row level security;
alter table public.memory_relations enable row level security;

revoke all on public.memory_entities, public.memory_relations from anon;
grant select, insert, update, delete on public.memory_entities, public.memory_relations to authenticated;

drop policy if exists memory_entities_owner_select on public.memory_entities;
drop policy if exists memory_entities_owner_insert on public.memory_entities;
drop policy if exists memory_entities_owner_update on public.memory_entities;
drop policy if exists memory_entities_owner_delete on public.memory_entities;
create policy memory_entities_owner_select on public.memory_entities for select to authenticated using (owner_id = (select auth.uid()));
create policy memory_entities_owner_insert on public.memory_entities for insert to authenticated with check (owner_id = (select auth.uid()));
create policy memory_entities_owner_update on public.memory_entities for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy memory_entities_owner_delete on public.memory_entities for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists memory_relations_owner_select on public.memory_relations;
drop policy if exists memory_relations_owner_insert on public.memory_relations;
drop policy if exists memory_relations_owner_update on public.memory_relations;
drop policy if exists memory_relations_owner_delete on public.memory_relations;
create policy memory_relations_owner_select on public.memory_relations for select to authenticated using (owner_id = (select auth.uid()));
create policy memory_relations_owner_insert on public.memory_relations for insert to authenticated with check (owner_id = (select auth.uid()) and exists (select 1 from public.memory_entities e where e.id = from_entity_id and e.owner_id = (select auth.uid())) and exists (select 1 from public.memory_entities e where e.id = to_entity_id and e.owner_id = (select auth.uid())));
create policy memory_relations_owner_update on public.memory_relations for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy memory_relations_owner_delete on public.memory_relations for delete to authenticated using (owner_id = (select auth.uid()));
