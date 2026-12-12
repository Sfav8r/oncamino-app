-- OnCamino AI Trip Pass (staging). Replaces the earlier 60-day rule.
-- One $30 pass covers one saved Camino trip. Access starts at purchase and ends 14 days after the planned
-- finish or 12 months after purchase, whichever comes first. Changing the trip's dates never resets usage
-- and never moves the 12-month maximum. Usage is counted only when an answer is delivered.
-- Everything here is enforced on the server: the client can read its own pass, nothing else.

create schema if not exists trippass;

-- Settings. Limits are test values (Paul, 12 Dec 2026): measure costs before advertising them.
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
  pending_minutes    int  not null default 5,   -- a reservation not committed within this time stops holding a slot
  rate_per_10min     int  not null default 20,  -- most requests per pass in 10 minutes (abuse and runaway-cost guard)
  updated_at         timestamptz not null default now()
);
insert into trippass.config (id) values (1) on conflict (id) do nothing;

create table if not exists trippass.passes (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null,
  trip_ref         text not null,                 -- the saved trip (plans.id, or the app's trip key)
  purchased_at     timestamptz not null default now(),
  planned_finish   date not null,
  hard_max_at      timestamptz not null,          -- purchase + 12 months; never changes
  expires_at       timestamptz not null,          -- least(finish + 14 days, hard_max_at)
  question_limit   int not null,
  rebuild_limit    int not null,
  questions_used   int not null default 0 check (questions_used >= 0),
  rebuilds_used    int not null default 0 check (rebuilds_used >= 0),
  status           text not null default 'active' check (status in ('active', 'refunded', 'revoked')),
  payment_ref      text not null unique,          -- Stripe Checkout session id (test mode in staging)
  amount_cents     int not null,
  review           text,                          -- set when a paid pass needs a look (e.g. refund): never blocks the grant
  currency         text not null,
  updated_at       timestamptz not null default now(),
  unique (user_id, trip_ref)                      -- one pass per saved trip
);
create index if not exists passes_user on trippass.passes (user_id);

-- Every request the Guide handles, counted or not: the cost data for setting real limits.
create table if not exists trippass.events (
  id            uuid primary key default gen_random_uuid(),
  pass_id       uuid references trippass.passes (id) on delete cascade,
  user_id       uuid not null,
  kind          text not null check (kind in ('question', 'rebuild')),
  state         text not null default 'pending' check (state in ('pending', 'counted', 'failed', 'declined', 'sos', 'expired')),
  topic_tokens_in   int, topic_tokens_out int,
  tokens_in     int, tokens_out int,
  cost_usd      numeric(10, 6),
  model         text,
  created_at    timestamptz not null default now(),
  settled_at    timestamptz
);
create index if not exists events_pass on trippass.events (pass_id, state);

-- Expiry rule. Midnight at the end of (finish + 14 days), Spain time, capped by the 12-month maximum.
create or replace function trippass.expiry(p_finish date, p_hard_max timestamptz, p_days int)
returns timestamptz language sql immutable as $$
  select least(((p_finish + (p_days + 1))::timestamp at time zone 'Europe/Madrid'), p_hard_max);
$$;

-- Grant a pass after a verified payment. Idempotent on payment_ref (Stripe can send a webhook twice).
create or replace function trippass.grant_pass(p_user uuid, p_trip text, p_finish date, p_payment text, p_amount int, p_currency text, p_at timestamptz default now())
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; hm timestamptz;
begin
  select * into p from passes where payment_ref = p_payment;
  if found then return p; end if;
  select * into c from config where id = 1;
  if p_amount <> c.price_cents or lower(p_currency) <> c.currency then raise exception 'tp_wrong_amount'; end if;
  hm := p_at + make_interval(months => c.max_months);
  -- Dates are checked before checkout. A payment that still arrives for a trip already over, or ending after the
  -- 12 months, gets its pass anyway (money taken = pass given) and is flagged for Paul to review or refund.
  insert into passes (user_id, trip_ref, purchased_at, planned_finish, hard_max_at, expires_at, question_limit, rebuild_limit, payment_ref, amount_cents, currency, review)
  values (p_user, p_trip, p_at, p_finish, hm, expiry(p_finish, hm, c.days_after_finish), c.question_limit, c.rebuild_limit, p_payment, p_amount, lower(p_currency),
    case when expiry(p_finish, hm, c.days_after_finish) <= p_at then 'trip already over at payment: refund'
         when (p_finish + (c.days_after_finish + 1))::timestamp at time zone 'Europe/Madrid' > hm then 'trip ends after the 12 months: check with the buyer'
         else null end)
  returning * into p;
  return p;
end $$;

-- The same trip's dates changed: the expiry follows the new finish, the 12-month maximum and the usage stay.
create or replace function trippass.update_finish(p_user uuid, p_trip text, p_finish date)
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes;
begin
  select * into c from config where id = 1;
  update passes set planned_finish = p_finish, expires_at = expiry(p_finish, hard_max_at, c.days_after_finish), updated_at = now()
   where user_id = p_user and trip_ref = p_trip and status = 'active' returning * into p;
  if not found then raise exception 'tp_no_pass'; end if;
  return p;
end $$;

-- Hold one slot before calling the AI. Fails when the pass is missing, expired or used up.
-- Committed answers plus live reservations may never exceed the limit (row lock: no double spending).
create or replace function trippass.reserve(p_user uuid, p_trip text, p_kind text, p_at timestamptz default now())
returns uuid language plpgsql security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; held int; ev uuid;
begin
  if p_kind not in ('question', 'rebuild') then raise exception 'tp_bad_kind'; end if;
  select * into c from config where id = 1;
  select * into p from passes where user_id = p_user and trip_ref = p_trip for update;
  if not found or p.status <> 'active' then raise exception 'tp_no_pass'; end if;
  if p_at >= p.expires_at then raise exception 'tp_expired'; end if;
  if (select count(*) from events where pass_id = p.id and created_at > p_at - interval '10 minutes') >= c.rate_per_10min then raise exception 'tp_slow_down'; end if;
  select count(*) into held from events where pass_id = p.id and kind = p_kind and state = 'pending'
    and created_at > p_at - make_interval(mins => c.pending_minutes);
  if p_kind = 'question' and p.questions_used + held >= p.question_limit then raise exception 'tp_questions_used_up'; end if;
  if p_kind = 'rebuild' and p.rebuilds_used + held >= p.rebuild_limit then raise exception 'tp_rebuilds_used_up'; end if;
  insert into events (pass_id, user_id, kind, created_at) values (p.id, p_user, p_kind, p_at) returning id into ev;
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
  if e.kind = 'question' then update passes set questions_used = questions_used + 1, updated_at = now() where id = e.pass_id;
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
create or replace function trippass.log_uncounted(p_user uuid, p_trip text, p_state text, p_tin int, p_tout int, p_cost numeric, p_model text)
returns void language plpgsql security definer set search_path = trippass, pg_temp as $$
declare pid uuid;
begin
  if p_state not in ('declined', 'sos', 'expired') then raise exception 'tp_bad_state'; end if;
  select id into pid from passes where user_id = p_user and trip_ref = p_trip;
  insert into events (pass_id, user_id, kind, state, topic_tokens_in, topic_tokens_out, cost_usd, model, settled_at)
  values (pid, p_user, 'question', p_state, p_tin, p_tout, p_cost, p_model, now());
end $$;

-- What the app shows: what's left, when it ends, and a warning before it runs out.
create or replace function trippass.status(p_user uuid, p_trip text, p_at timestamptz default now())
returns jsonb language plpgsql stable security definer set search_path = trippass, pg_temp as $$
declare c trippass.config; p trippass.passes; ql int; rl int; w text[] := '{}';
begin
  select * into c from config where id = 1;
  select * into p from passes where user_id = p_user and trip_ref = p_trip;
  if not found or p.status <> 'active' then
    return jsonb_build_object('has_pass', false, 'price_cents', c.price_cents, 'currency', c.currency,
      'question_limit', c.question_limit, 'rebuild_limit', c.rebuild_limit, 'max_months', c.max_months);
  end if;
  ql := greatest(p.question_limit - p.questions_used, 0); rl := greatest(p.rebuild_limit - p.rebuilds_used, 0);
  if p_at >= p.expires_at then w := w || 'expired'::text;
  else
    if ql = 0 then w := w || 'questions_used_up'::text; elsif ql <= c.warn_questions then w := w || 'questions_low'::text; end if;
    if rl = 0 then w := w || 'rebuilds_used_up'::text; elsif rl <= c.warn_rebuilds then w := w || 'rebuilds_low'::text; end if;
    if p.expires_at - p_at <= interval '7 days' then w := w || 'ends_soon'::text; end if;
  end if;
  return jsonb_build_object('has_pass', true, 'active', p_at < p.expires_at, 'trip_ref', p.trip_ref,
    'purchased_at', p.purchased_at, 'planned_finish', p.planned_finish, 'expires_at', p.expires_at, 'hard_max_at', p.hard_max_at,
    'questions_left', ql, 'question_limit', p.question_limit, 'rebuilds_left', rl, 'rebuild_limit', p.rebuild_limit, 'warnings', to_jsonb(w));
end $$;

-- Access: tables are closed to the app (RLS on, no write policies). A signed-in user may read only their own pass.
alter table trippass.config enable row level security;
alter table trippass.passes enable row level security;
alter table trippass.events enable row level security;
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'auth') then
    execute 'drop policy if exists own_pass on trippass.passes';
    execute 'create policy own_pass on trippass.passes for select using (auth.uid() = user_id)';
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
