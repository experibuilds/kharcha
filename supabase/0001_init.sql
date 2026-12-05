-- kharcha schema v1. Run once in the Supabase SQL editor.
create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  saving_pct numeric not null default 10 check (saving_pct between 0 and 100),
  emergency_months int not null default 3 check (emergency_months between 1 and 24),
  cash_now numeric not null default 0,            -- free cash today (EUR), for affordability
  created_at timestamptz not null default now()
);

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Household',
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_by uuid not null references auth.users on delete cascade default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  display_name text,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- Recurring items: monthly bills/income and rare costs (yearly insurance etc.)
create table if not exists public.recurring (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  kind text not null default 'expense' check (kind in ('expense','income')),
  name text not null,
  amount numeric not null check (amount > 0),
  currency text not null default 'EUR' check (currency in ('EUR','PKR')),
  category text not null default 'Other',
  every_months int not null default 1 check (every_months between 1 and 60),
  next_due date not null,
  remind_days int not null default 3 check (remind_days between 0 and 60),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  kind text not null default 'expense' check (kind in ('expense','income')),
  amount numeric not null check (amount > 0),
  currency text not null default 'EUR' check (currency in ('EUR','PKR')),
  pkr_per_eur numeric not null check (pkr_per_eur > 0),   -- rate locked on the entry date
  amount_eur numeric not null,
  category text not null default 'Other',
  merchant text,
  note text,
  spent_on date not null default current_date,
  recurring_id uuid references public.recurring on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists transactions_user_date on public.transactions (user_id, spent_on desc);
create index if not exists transactions_house_date on public.transactions (household_id, spent_on desc);

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  kind text not null default 'goal' check (kind in ('goal','emergency')),
  name text not null,
  target_amount numeric,                 -- null for emergency (computed from expenses)
  target_date date,
  saved_eur numeric not null default 0,
  created_at timestamptz not null default now()
);

-- Committees (rotating savings pots)
create table if not exists public.committees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  name text not null,
  monthly_amount numeric not null check (monthly_amount > 0),
  currency text not null default 'PKR' check (currency in ('EUR','PKR')),
  members int not null check (members between 2 and 100),
  member_names text,
  start_month date not null,             -- first day of first round's month
  payout_month date not null,            -- first day of the month I receive the pot
  due_day int not null default 1 check (due_day between 1 and 28),
  goal_id uuid references public.goals on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.committee_payments (
  committee_id uuid not null references public.committees on delete cascade,
  month date not null,
  paid_at timestamptz not null default now(),
  primary key (committee_id, month)
);

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- ---------- helpers ----------
create or replace function public.is_member(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_members where household_id = hid and user_id = auth.uid());
$$;

create or replace function public.can_see(owner uuid, hid uuid) returns boolean
language sql stable as $$
  select owner = auth.uid() or (hid is not null and public.is_member(hid));
$$;

create or replace function public.join_household(code text, my_name text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  select id into hid from households where invite_code = upper(trim(code));
  if hid is null then raise exception 'Invite code not found'; end if;
  insert into household_members (household_id, user_id, display_name)
  values (hid, auth.uid(), my_name) on conflict do nothing;
  return hid;
end $$;

-- creator becomes member automatically
create or replace function public.households_add_creator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into household_members (household_id, user_id, display_name)
  values (new.id, new.created_by, (select display_name from profiles where id = new.created_by))
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists households_add_creator on public.households;
create trigger households_add_creator after insert on public.households
  for each row execute function public.households_add_creator();

-- profile row on sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.recurring enable row level security;
alter table public.transactions enable row level security;
alter table public.goals enable row level security;
alter table public.committees enable row level security;
alter table public.committee_payments enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists own on public.profiles;
create policy own on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists read_member on public.households;
create policy read_member on public.households for select using (public.is_member(id) or created_by = auth.uid());
drop policy if exists create_own on public.households;
create policy create_own on public.households for insert with check (created_by = auth.uid());
drop policy if exists edit_creator on public.households;
create policy edit_creator on public.households for update using (created_by = auth.uid());
drop policy if exists delete_creator on public.households;
create policy delete_creator on public.households for delete using (created_by = auth.uid());

drop policy if exists read_members on public.household_members;
create policy read_members on public.household_members for select using (public.is_member(household_id));
drop policy if exists leave on public.household_members;
create policy leave on public.household_members for delete using (user_id = auth.uid());

-- shared-capable tables: owner or household member can read & write; household must be one I belong to
do $$
declare t text;
begin
  foreach t in array array['recurring','transactions','goals'] loop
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

drop policy if exists own on public.committees;
create policy own on public.committees for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists own on public.committee_payments;
create policy own on public.committee_payments for all
  using (exists (select 1 from committees c where c.id = committee_id and c.user_id = auth.uid()))
  with check (exists (select 1 from committees c where c.id = committee_id and c.user_id = auth.uid()));

drop policy if exists own on public.push_subscriptions;
create policy own on public.push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- server access for the daily reminder job (no service key needed) ----------
-- The job proves itself with CRON_SECRET; only its SHA-256 hash is stored here.
create table if not exists public.app_secrets (name text primary key, sha256 text not null);
alter table public.app_secrets enable row level security; -- no policies: nobody can read it via the API
insert into public.app_secrets (name, sha256)
values ('cron', 'bc10d2fba96ee1a3d450fdcba5a898ea5a9c086b203eac9e6bfc1f06a02398b1')
on conflict (name) do update set sha256 = excluded.sha256;

create or replace function public.cron_ok(p_secret text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from app_secrets where name = 'cron' and sha256 = encode(extensions.digest(p_secret, 'sha256'), 'hex'));
$$;

create or replace function public.reminder_data(p_secret text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare users uuid[]; houses uuid[];
begin
  if not cron_ok(p_secret) then raise exception 'forbidden'; end if;
  select coalesce(array_agg(distinct user_id), '{}') into users from push_subscriptions;
  select coalesce(array_agg(distinct household_id), '{}') into houses from household_members where user_id = any(users);
  return jsonb_build_object(
    'subs', (select coalesce(jsonb_agg(s), '[]') from push_subscriptions s),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('household_id', m.household_id, 'user_id', m.user_id)), '[]') from household_members m where m.household_id = any(houses)),
    'recurring', (select coalesce(jsonb_agg(r), '[]') from recurring r where r.active and (r.user_id = any(users) or r.household_id = any(houses))),
    'committees', (select coalesce(jsonb_agg(c), '[]') from committees c where c.user_id = any(users)),
    'paid', (select coalesce(jsonb_agg(p.committee_id), '[]') from committee_payments p where p.month = date_trunc('month', (now() at time zone 'Europe/Berlin'))::date)
  );
end $$;

create or replace function public.drop_push_sub(p_secret text, p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not cron_ok(p_secret) then raise exception 'forbidden'; end if;
  delete from push_subscriptions where endpoint = p_endpoint;
end $$;

revoke all on function public.reminder_data(text) from public;
revoke all on function public.drop_push_sub(text, text) from public;
revoke all on function public.cron_ok(text) from public;
grant execute on function public.reminder_data(text) to anon, authenticated;
grant execute on function public.drop_push_sub(text, text) to anon, authenticated;
