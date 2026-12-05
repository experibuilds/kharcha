-- kharcha v1.1: custom categories + budgets, trips, own exchange rate, one-time planned costs.

-- profile: my own transfer rate (e.g. TapTapSend) and partner label
alter table public.profiles add column if not exists my_rate numeric check (my_rate is null or my_rate > 0);
alter table public.profiles add column if not exists partner_label text not null default 'Wife';

-- recurring: every_months = 0 means a one-time planned cost (set aside until its due date)
alter table public.recurring drop constraint if exists recurring_every_months_check;
alter table public.recurring add constraint recurring_every_months_check check (every_months between 0 and 60);

-- categories: custom ones, and monthly budgets for any category (default or custom)
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  kind text not null default 'expense' check (kind in ('expense','income')),
  name text not null check (length(trim(name)) between 1 and 40),
  custom boolean not null default true,
  monthly_budget numeric check (monthly_budget is null or monthly_budget >= 0),
  created_at timestamptz not null default now(),
  unique (user_id, kind, name)
);

-- trips: planned budget, where the money comes from, and actual spending (transactions.trip_id)
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  plan jsonb not null default '[]',            -- [{label, amount, currency}]
  from_month_eur numeric not null default 0,   -- this month's flexible money
  from_saving_eur numeric not null default 0,  -- cut from this month's saving
  from_cash_eur numeric not null default 0,    -- from cash already saved
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

alter table public.transactions add column if not exists trip_id uuid references public.trips on delete set null;

alter table public.categories enable row level security;
alter table public.trips enable row level security;

do $$
declare t text;
begin
  foreach t in array array['categories','trips'] loop
    execute format('drop policy if exists see on public.%I', t);
    execute format('create policy see on public.%I for select using (public.can_see(user_id, household_id))', t);
    execute format('drop policy if exists ins on public.%I', t);
    execute format('create policy ins on public.%I for insert with check (user_id = auth.uid() and (household_id is null or public.is_member(household_id)))', t);
    execute format('drop policy if exists upd on public.%I', t);
    execute format('create policy upd on public.%I for update using (public.can_see(user_id, household_id)) with check (household_id is null or public.is_member(household_id))', t);
    execute format('drop policy if exists del on public.%I', t);
    execute format('create policy del on public.%I for delete using (public.can_see(user_id, household_id))', t);
  end loop;
end $$;
