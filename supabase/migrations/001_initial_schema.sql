-- Agent Office: Phase 2 initial schema & RLS policies

create table if not exists public.runs (
  id uuid primary key,
  prompt text not null,
  status text not null check (status in ('running', 'completed', 'needs_boss', 'failed')),
  published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key,
  run_id uuid not null references public.runs(id) on delete cascade,
  title text not null,
  criteria jsonb not null default '[]'::jsonb,
  status text not null check (status in ('todo', 'doing', 'rejected', 'needs_boss', 'done')),
  retries integer not null default 0 check (retries >= 0)
);

create table if not exists public.events (
  id uuid primary key,
  run_id uuid not null references public.runs(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete set null,
  seq integer not null check (seq > 0),
  agent text not null check (agent in ('manager', 'qa', 'backend', 'runner')),
  type text not null check (
    type in (
      'run_started',
      'task_created',
      'agent_started',
      'agent_output',
      'test_passed',
      'test_failed',
      'escalated',
      'run_finished'
    )
  ),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, seq)
);

create index if not exists idx_tasks_run_id on public.tasks(run_id);
create index if not exists idx_events_run_id_seq on public.events(run_id, seq);

-- Row Level Security: public site is read-only and can read published runs only.
alter table public.runs enable row level security;
alter table public.tasks enable row level security;
alter table public.events enable row level security;

drop policy if exists "Public can read published runs" on public.runs;
create policy "Public can read published runs"
  on public.runs
  for select
  to anon, authenticated
  using (published = true);

drop policy if exists "Public can read tasks of published runs" on public.tasks;
create policy "Public can read tasks of published runs"
  on public.tasks
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.runs r
      where r.id = tasks.run_id and r.published = true
    )
  );

drop policy if exists "Public can read events of published runs" on public.events;
create policy "Public can read events of published runs"
  on public.events
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.runs r
      where r.id = events.run_id and r.published = true
    )
  );

-- Enable Realtime for live dashboard & office updates (Phase 3+)
alter publication supabase_realtime add table public.runs;
alter publication supabase_realtime add table public.tasks;
alter publication supabase_realtime add table public.events;
