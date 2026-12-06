-- kharcha v1.2: bills others pay you back (e.g. rent split with flatmates) and refunds.

-- money paid back to you is a "refund": it lowers spending in its category
alter table public.transactions drop constraint if exists transactions_kind_check;
alter table public.transactions add constraint transactions_kind_check check (kind in ('expense','income','refund'));

-- recurring bills: part paid back by others
alter table public.recurring add column if not exists share_back numeric not null default 0 check (share_back >= 0);
alter table public.recurring add column if not exists share_with text;  -- comma-separated names

-- who still owes you what
create table if not exists public.owed (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  from_name text not null,
  amount numeric not null check (amount > 0),
  currency text not null default 'EUR' check (currency in ('EUR','PKR')),
  category text not null default 'Other',
  recurring_id uuid references public.recurring on delete set null,
  for_tx uuid references public.transactions on delete set null,
  due_from date not null default current_date,
  received_tx uuid references public.transactions on delete set null,
  created_at timestamptz not null default now()
);
alter table public.owed enable row level security;
drop policy if exists see on public.owed;
create policy see on public.owed for select using (public.can_see(user_id, household_id));
drop policy if exists ins on public.owed;
create policy ins on public.owed for insert with check (user_id = auth.uid() and (household_id is null or public.is_member(household_id)));
drop policy if exists upd on public.owed;
create policy upd on public.owed for update using (public.can_see(user_id, household_id)) with check (household_id is null or public.is_member(household_id));
drop policy if exists del on public.owed;
create policy del on public.owed for delete using (public.can_see(user_id, household_id));
