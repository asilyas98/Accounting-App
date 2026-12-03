-- Books & Taxes — run once in Supabase → SQL Editor (use a separate Supabase project for this app)
-- Each signed-in user's books are stored as JSON documents:
--   settings, profile-2026, tx-2026-03 (one per month), mi-2026 (mileage per year)
create table if not exists public.docs (
  user_id    uuid not null references auth.users(id) on delete cascade,
  id         text not null check (id ~ '^(settings|profile-\d{4}|tx-\d{4}-\d{2}|mi-\d{4})$'),
  body       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.docs enable row level security;

drop policy if exists "docs: owner read"   on public.docs;
drop policy if exists "docs: owner insert" on public.docs;
drop policy if exists "docs: owner update" on public.docs;
drop policy if exists "docs: owner delete" on public.docs;

create policy "docs: owner read"   on public.docs for select using (auth.uid() = user_id);
create policy "docs: owner insert" on public.docs for insert with check (auth.uid() = user_id);
create policy "docs: owner update" on public.docs for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "docs: owner delete" on public.docs for delete using (auth.uid() = user_id);

-- Guard against runaway documents (~1 MB each)
alter table public.docs drop constraint if exists docs_body_size;
alter table public.docs add constraint docs_body_size check (pg_column_size(body) < 1000000);
