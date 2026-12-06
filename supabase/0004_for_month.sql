-- kharcha v1.2.2: a payment can count for a different month than the day it was paid
-- (e.g. December rent paid early on 30 November).
alter table public.transactions add column if not exists for_month date;
