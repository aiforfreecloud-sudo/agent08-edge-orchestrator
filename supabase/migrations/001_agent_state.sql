create extension if not exists pgcrypto;

create table if not exists public.agent_jobs (
  id uuid primary key default gen_random_uuid(),
  agent_id text not null check (agent_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  task text not null check (char_length(task) between 1 and 10000),
  complexity text not null default 'medium' check (complexity in ('low', 'medium', 'high')),
  status text not null default 'queued' check (status in ('queued', 'running', 'complete', 'failed')),
  delegated_at timestamptz not null default now(),
  completed_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists agent_jobs_status_idx on public.agent_jobs (status, delegated_at desc);

create table if not exists public.agent_heartbeats (
  agent_id text primary key check (agent_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  last_seen timestamptz not null default now(),
  status text not null default 'healthy' check (status in ('healthy', 'degraded', 'offline')),
  metadata jsonb not null default '{}'::jsonb
);

alter table public.agent_jobs enable row level security;
alter table public.agent_heartbeats enable row level security;

revoke all on public.agent_jobs from anon, authenticated;
revoke all on public.agent_heartbeats from anon, authenticated;
