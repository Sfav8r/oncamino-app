-- OnCamino AI Trip Pass (staging). Replaces the earlier 60-day rule. Decisions: Paul, 12 Dec 2026.
-- One $30 pass covers one saved Camino trip. Access starts at purchase and ends 14 days after the planned finish or
-- 12 months after purchase, whichever comes first. Changing the trip's dates never resets usage and never moves the
-- 12-month maximum. Usage counts only when an answer is delivered. One travel companion shares the allowance.
-- Every account gets 3 free questions before buying. Refund: the trip hasn't started and fewer than 10 used.
-- Everything is enforced here, on the server: the app can read its own pass, nothing else.

create schema if not exists trippass;

-- Settings. Limits are test values: measure costs before advertising them. New passes copy the limits at purchase.
create table if not exists trippass.config (
  id                 int primary key default 1 check (id = 1),
  price_cents        int  not null default 3000,
  currency           text not null default 'usd',
  question_limit     int  not null default 150,
  rebuild_limit      int  not null default 10,
  days_after_finish  int  not null default 14,
  max_months         int  not null default 12,
  warn_questions     int  not null default 15,  -- warn when this many or fewer questions are left
  warn_rebuilds      int  not null default 2,
  pending_minutes    int  not null default 5,   -- a reservation not settled within this time stops holding a slot
  rate_per_10min     int  not null default 20,  -- most requests per pass (or free account) in 10 minutes
  free_questions     int  not null default 3,   -- per account, before any pass
  refund_max_used    int  not null default 10,  -- refund only if questions + rebuilds used is below this
  updated_at         timestamptz not null default now()
);
insert into trippass.config (id) values (1) on conflict (id) do nothing;

create table if not exists trippass.passes (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null,                 -- the buyer
  companion_id     uuid,                          -- one travel companion, same trip, same allowance
  trip_ref         text not null,                 -- the saved trip (plans.id, or the app's trip key)
  purchased_at     timestamptz not null default now(),
  planned_start    date,
  planned_finish   date not null,
  hard_max_at      timestamptz not null,          -- purchase + 12 months; never changes
  expires_at       timestamptz not null,          -- least(finish + 14 days, hard_max_at)
  question_limit   int not null,
  rebuild_limit    int not null,
  questions_used   int not null default 0 check (questions_used >= 0),
  rebuilds_used    int not null default 0 check (rebuilds_used >= 0),
  status           text not null default 'active' check (status in ('active', 'refunded', 'revoked')),
  refund_state     text check (refund_state in ('requested', 'refunded', 'declined')),
  refund_requested_at timestamptz,
  payment_ref      text not null unique,          -- Stripe Checkout session id (test mode in staging)
  amount_cents     int not null,
  currency         text not null,
  review           text,                          -- set when a paid pass needs Paul's look (never blocks the grant)
  updated_at       timestamptz not null default now(),
  unique (user_id, trip_ref),                     -- one pass per saved trip
  check (companion_id is null or companion_id <> user_id)
);
create index if not exists passes_user on trippass.passes (user_id);
create index if not exists passes_companion on trippass.passes (companion_id);

-- Free questions per account (before buying).
create table if not exists trippass.free_usage (
  user_id    uuid primary key,
  used       int not null default 0 check (used >= 0),
  updated_at timestamptz not null default now()
);

-- Every request the Guide handles, counted or not: the cost data for setting real limits. No question or answer text.
create table if not exists trippass.events (
  id            uuid primary key default gen_random_uuid(),
  pass_id       uuid references trippass.passes (id) on delete cascade,
  user_id       uuid not null,
  free          boolean not null default false,
  kind          text not null check (kind in ('question', 'rebuild')),
  state         text not null default 'pending' check (state in ('pending', 'counted', 'failed', 'declined', 'sos', 'expired')),
  lang          text,
  topic_tokens_in   int, topic_tokens_out int,
  tokens_in     int, tokens_out int,
  cost_usd      numeric(10, 6),
  model         text,
  created_at    timestamptz not null default now(),
  settled_at    timestamptz
);
create index if not exists events_pass on trippass.events (pass_id, state);
create index if not exists events_user on trippass.events (user_id, created_at);

-- Expiry rule. Midnight at the end of (finish + 14 days), Spain time, capped by the 12-month maximum.
create or replace function trippass.expiry(p_finish date, p_hard_max timestamptz, p_days int)
returns timestamptz language sql immutable as $$
  select least(((p_finish + (p_days + 1))::timestamp at time zone 'Europe/Madrid'), p_hard_max);
$$;

-- The pass a user may use for a trip: as the buyer or as the companion.
create or replace function trippass.find_pass(p_user uuid, p_trip text)
returns trippass.passes language sql stable security definer set search_path = trippass, pg_temp as $$
  select * from passes where trip_ref = p_trip and (user_id = p_user or companion_id = p_user)
  order by (user_id = p_user) desc, purchased_at desc limit 1;
$$;

-- Grant a pass after a verified payment. Idempotent on payment_ref (Stripe can send a webhook twice).
create or replace function trippass.grant_pass(p_user uuid, p_trip text, p_finish date, p_payment text, p_amount int, p_currency text, p_at timestamptz default now(), p_start date default null)
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; hm timestamptz;
begin
  select * into p from passes where payment_ref = p_payment;
  if found then return p; end if;
  select * into c from config where id = 1;
  if p_amount <> c.price_cents or lower(p_currency) <> c.currency then raise exception 'tp_wrong_amount'; end if;
  hm := p_at + make_interval(months => c.max_months);
  -- Bought again after a refund (or revocation): the old, inactive pass for this trip makes way for the new one.
  delete from passes where user_id = p_user and trip_ref = p_trip and status <> 'active';
  -- Dates are checked before checkout. A payment that still arrives for a trip already over, or ending after the
  -- 12 months, gets its pass anyway (money taken = pass given) and is flagged for Paul to review or refund.
  insert into passes (user_id, trip_ref, purchased_at, planned_start, planned_finish, hard_max_at, expires_at, question_limit, rebuild_limit, payment_ref, amount_cents, currency, review)
  values (p_user, p_trip, p_at, p_start, p_finish, hm, expiry(p_finish, hm, c.days_after_finish), c.question_limit, c.rebuild_limit, p_payment, p_amount, lower(p_currency),
    case when expiry(p_finish, hm, c.days_after_finish) <= p_at then 'trip already over at payment: refund'
         when (p_finish + (c.days_after_finish + 1))::timestamp at time zone 'Europe/Madrid' > hm then 'trip ends after the 12 months: check with the buyer'
         else null end)
  returning * into p;
  return p;
end $$;

-- The same trip's dates changed (buyer only): the expiry follows the new finish; the 12-month maximum and usage stay.
create or replace function trippass.update_finish(p_user uuid, p_trip text, p_finish date, p_start date default null)
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes;
begin
  select * into c from config where id = 1;
  update passes set planned_finish = p_finish, planned_start = coalesce(p_start, planned_start),
         expires_at = expiry(p_finish, hard_max_at, c.days_after_finish), updated_at = now()
   where user_id = p_user and trip_ref = p_trip and status = 'active' returning * into p;
  if not found then raise exception 'tp_no_pass'; end if;
  return p;
end $$;

-- One travel companion (buyer only). Adding someone else replaces the companion; their use stays counted.
create or replace function trippass.set_companion(p_user uuid, p_trip text, p_companion uuid)
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare p trippass.passes;
begin
  if p_companion = p_user then raise exception 'tp_companion_self'; end if;
  update passes set companion_id = p_companion, updated_at = now()
   where user_id = p_user and trip_ref = p_trip and status = 'active' returning * into p;
  if not found then raise exception 'tp_no_pass'; end if;
  return p;
end $$;

-- Refund request (buyer only): before the trip starts and with fewer than 10 used. Access ends at once; Paul
-- refunds the payment in Stripe (no automatic money movement).
create or replace function trippass.request_refund(p_user uuid, p_trip text, p_at timestamptz default now())
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes;
begin
  select * into c from config where id = 1;
  select * into p from passes where user_id = p_user and trip_ref = p_trip for update;
  if not found or p.status <> 'active' then raise exception 'tp_no_pass'; end if;
  if p.planned_start is null or p_at >= (p.planned_start::timestamp at time zone 'Europe/Madrid') then raise exception 'tp_refund_started'; end if;
  if p.questions_used + p.rebuilds_used >= c.refund_max_used then raise exception 'tp_refund_used'; end if;
  update passes set status = 'refunded', refund_state = 'requested', refund_requested_at = p_at, updated_at = now() where id = p.id returning * into p;
  return p;
end $$;

-- Hold one slot before calling the AI. A pass (buyer or companion), or a free question for an account that has
-- never bought one. Committed answers plus live reservations never exceed the limit (row lock: no double spending).
create or replace function trippass.reserve(p_user uuid, p_trip text, p_kind text, p_at timestamptz default now(), p_lang text default null)
returns uuid language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; held int; ev uuid; fu int;
begin
  if p_kind not in ('question', 'rebuild') then raise exception 'tp_bad_kind'; end if;
  select * into c from config where id = 1;
  select * into p from passes where id = (find_pass(p_user, p_trip)).id for update;
  if not found or p.status <> 'active' then
    -- free questions: never for rebuilds, never for anyone who has bought a pass
    if p_kind <> 'question' or exists (select 1 from passes where user_id = p_user) then raise exception 'tp_no_pass'; end if;
    perform pg_advisory_xact_lock(hashtext(p_user::text));
    if (select count(*) from events where user_id = p_user and free and created_at > p_at - interval '10 minutes') >= c.rate_per_10min then raise exception 'tp_slow_down'; end if;
    select coalesce((select used from free_usage where user_id = p_user), 0) into fu;
    select count(*) into held from events where user_id = p_user and free and state = 'pending' and created_at > p_at - make_interval(mins => c.pending_minutes);
    if fu + held >= c.free_questions then raise exception 'tp_free_used_up'; end if;
    insert into events (pass_id, user_id, free, kind, lang, created_at) values (null, p_user, true, 'question', p_lang, p_at) returning id into ev;
    return ev;
  end if;
  if p_at >= p.expires_at then raise exception 'tp_expired'; end if;
  if (select count(*) from events where pass_id = p.id and created_at > p_at - interval '10 minutes') >= c.rate_per_10min then raise exception 'tp_slow_down'; end if;
  select count(*) into held from events where pass_id = p.id and kind = p_kind and state = 'pending'
    and created_at > p_at - make_interval(mins => c.pending_minutes);
  if p_kind = 'question' and p.questions_used + held >= p.question_limit then raise exception 'tp_questions_used_up'; end if;
  if p_kind = 'rebuild' and p.rebuilds_used + held >= p.rebuild_limit then raise exception 'tp_rebuilds_used_up'; end if;
  insert into events (pass_id, user_id, kind, lang, created_at) values (p.id, p_user, p_kind, p_lang, p_at) returning id into ev;
  return ev;
end $$;

-- The answer reached the user: count it and keep the cost.
create or replace function trippass.commit(p_event uuid, p_in int, p_out int, p_cost numeric, p_model text)
returns void language plpgsql security definer set search_path = trippass, pg_temp as $$
declare e trippass.events;
begin
  select * into e from events where id = p_event for update;
  if not found or e.state <> 'pending' then raise exception 'tp_bad_event'; end if;
  update events set state = 'counted', tokens_in = p_in, tokens_out = p_out, cost_usd = p_cost, model = p_model, settled_at = now() where id = p_event;
  if e.free then
    insert into free_usage (user_id, used) values (e.user_id, 1) on conflict (user_id) do update set used = free_usage.used + 1, updated_at = now();
  elsif e.kind = 'question' then update passes set questions_used = questions_used + 1, updated_at = now() where id = e.pass_id;
  else update passes set rebuilds_used = rebuilds_used + 1, updated_at = now() where id = e.pass_id; end if;
end $$;

-- The reply failed: free the slot, nothing counted (the cost of a partial call is still recorded).
create or replace function trippass.release(p_event uuid, p_in int, p_out int, p_cost numeric, p_model text)
returns void language plpgsql security definer set search_path = trippass, pg_temp as $$
begin
  update events set state = 'failed', tokens_in = p_in, tokens_out = p_out, cost_usd = p_cost, model = p_model, settled_at = now()
   where id = p_event and state = 'pending';
end $$;

-- Declined (off-topic) or sent to SOS: logged for costs, never counted.
create or replace function trippass.log_uncounted(p_user uuid, p_trip text, p_state text, p_tin int, p_tout int, p_cost numeric, p_model text, p_lang text default null)
returns void language plpgsql security definer set search_path = trippass, pg_temp as $$
begin
  if p_state not in ('declined', 'sos', 'expired') then raise exception 'tp_bad_state'; end if;
  insert into events (pass_id, user_id, kind, state, lang, topic_tokens_in, topic_tokens_out, cost_usd, model, settled_at)
  values ((find_pass(p_user, p_trip)).id, p_user, 'question', p_state, p_lang, p_tin, p_tout, p_cost, p_model, now());
end $$;

-- What the app shows: what's left, when it ends, warnings before running out, free questions before buying.
create or replace function trippass.status(p_user uuid, p_trip text, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; ql int; rl int; w text[] := '{}'; fl int;
begin
  select * into c from config where id = 1;
  p := find_pass(p_user, p_trip);
  if p.id is null or p.status <> 'active' then
    fl := case when exists (select 1 from passes where user_id = p_user) then 0
               else greatest(c.free_questions - coalesce((select used from free_usage where user_id = p_user), 0), 0) end;
    return jsonb_build_object('has_pass', false, 'price_cents', c.price_cents, 'currency', c.currency, 'max_months', c.max_months,
      'question_limit', c.question_limit, 'rebuild_limit', c.rebuild_limit, 'free_left', fl, 'free_questions', c.free_questions,
      'refund_state', p.refund_state);
  end if;
  ql := greatest(p.question_limit - p.questions_used, 0); rl := greatest(p.rebuild_limit - p.rebuilds_used, 0);
  if p_at >= p.expires_at then w := w || 'expired'::text;
  else
    if ql = 0 then w := w || 'questions_used_up'::text; elsif ql <= c.warn_questions then w := w || 'questions_low'::text; end if;
    if rl = 0 then w := w || 'rebuilds_used_up'::text; elsif rl <= c.warn_rebuilds then w := w || 'rebuilds_low'::text; end if;
    if p.expires_at - p_at <= interval '7 days' then w := w || 'ends_soon'::text; end if;
  end if;
  return jsonb_build_object('has_pass', true, 'active', p_at < p.expires_at, 'trip_ref', p.trip_ref,
    'role', case when p.user_id = p_user then 'buyer' else 'companion' end, 'has_companion', p.companion_id is not null,
    'purchased_at', p.purchased_at, 'planned_start', p.planned_start, 'planned_finish', p.planned_finish, 'expires_at', p.expires_at, 'hard_max_at', p.hard_max_at,
    'questions_left', ql, 'question_limit', p.question_limit, 'rebuilds_left', rl, 'rebuild_limit', p.rebuild_limit, 'warnings', to_jsonb(w),
    'refund_possible', p.user_id = p_user and p.planned_start is not null and p_at < (p.planned_start::timestamp at time zone 'Europe/Madrid')
      and p.questions_used + p.rebuilds_used < c.refund_max_used);
end $$;

-- Access: tables are closed to the app (RLS on, no write policies). A signed-in user may read only passes they
-- bought or share as the companion.
alter table trippass.config enable row level security;
alter table trippass.passes enable row level security;
alter table trippass.events enable row level security;
alter table trippass.free_usage enable row level security;
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    execute 'drop policy if exists own_pass on trippass.passes';
    execute 'create policy own_pass on trippass.passes for select using (auth.uid() = user_id or auth.uid() = companion_id)';
  end if;
  revoke all on all functions in schema trippass from public;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant usage on schema trippass to service_role';
    execute 'grant execute on all functions in schema trippass to service_role';
    execute 'grant all on all tables in schema trippass to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant usage on schema trippass to authenticated';
    execute 'grant select on trippass.passes to authenticated';
  end if;
end $$;
