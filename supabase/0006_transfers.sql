-- kharcha v1.3: money transfers EUR -> PKR (e.g. TapTapSend). Each transfer's real rate (fee included)
-- is used for rupee payments made after it, so the user never has to remember a rate.
create table if not exists public.transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade default auth.uid(),
  household_id uuid references public.households on delete cascade,
  sent_on date not null default current_date,
  eur_sent numeric not null check (eur_sent > 0),
  fee_eur numeric not null default 0 check (fee_eur >= 0),
  pkr_received numeric not null check (pkr_received > 0),
  service text not null default 'TapTapSend',
  note text,
  created_at timestamptz not null default now()
);
create index if not exists transfers_user_date on public.transfers (user_id, sent_on desc);
alter table public.transfers enable row level security;
drop policy if exists see on public.transfers;
create policy see on public.transfers for select using (public.can_see(user_id, household_id));
drop policy if exists ins on public.transfers;
create policy ins on public.transfers for insert with check (user_id = auth.uid() and (household_id is null or public.is_member(household_id)));
drop policy if exists upd on public.transfers;
create policy upd on public.transfers for update using (public.can_see(user_id, household_id)) with check (household_id is null or public.is_member(household_id));
drop policy if exists del on public.transfers;
create policy del on public.transfers for delete using (public.can_see(user_id, household_id));
