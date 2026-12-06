-- kharcha v1.2.4: one payment covering several months (e.g. electric Sep-Nov paid on 30 Nov)
alter table public.transactions add column if not exists covers text; -- comma-separated YYYY-MM
