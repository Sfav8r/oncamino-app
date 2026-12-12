-- Travel companion by code. The buyer gets a short single-use code to send; the companion signs in, opens their own
-- copy of the trip and enters it. The companion's own saved trip is linked to the pass (companion_trip), so the
-- pass works from their plan too. One companion at a time: a new companion joining replaces the previous one.
alter table trippass.passes add column if not exists invite_code text unique;
alter table trippass.passes add column if not exists companion_trip text;

create or replace function trippass.find_pass(p_user uuid, p_trip text)
returns trippass.passes language sql stable security definer set search_path = trippass, pg_temp as $$
  select * from passes
   where (user_id = p_user and trip_ref = p_trip)
      or (companion_id = p_user and (companion_trip = p_trip or (companion_trip is null and trip_ref = p_trip)))
   order by (user_id = p_user) desc, purchased_at desc limit 1;
$$;

-- Buyer only: the current code, or a new one. Letters and digits that can't be confused (no 0/O, 1/I/L).
create or replace function trippass.invite_code(p_user uuid, p_trip text, p_new boolean default false)
returns text language plpgsql security definer set search_path = trippass, pg_temp as $$
declare p trippass.passes; a text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; c text; i int; tries int := 0;
begin
  select * into p from passes where user_id = p_user and trip_ref = p_trip and status = 'active' for update;
  if not found then raise exception 'tp_no_pass'; end if;
  if p.invite_code is not null and not p_new then return p.invite_code; end if;
  loop
    c := '';
    for i in 1..8 loop c := c || substr(a, 1 + floor(random() * length(a))::int, 1); end loop;
    c := substr(c, 1, 4) || '-' || substr(c, 5, 4);
    exit when not exists (select 1 from passes where invite_code = c);
    tries := tries + 1; if tries > 20 then raise exception 'code'; end if;
  end loop;
  update passes set invite_code = c, updated_at = now() where id = p.id;
  return c;
end $$;

-- The companion enters the code from their own saved trip. The code is used up when they join.
create or replace function trippass.join_pass(p_user uuid, p_trip text, p_code text, p_at timestamptz default now())
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare p trippass.passes; k text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if length(k) <> 8 then raise exception 'tp_code_unknown'; end if;
  k := substr(k, 1, 4) || '-' || substr(k, 5, 4);
  select * into p from passes where invite_code = k for update;
  if not found then raise exception 'tp_code_unknown'; end if;
  if p.user_id = p_user then raise exception 'tp_companion_self'; end if;
  if p.status <> 'active' or p_at >= p.expires_at then raise exception 'tp_expired'; end if;
  update passes set companion_id = p_user, companion_trip = p_trip, invite_code = null, updated_at = now()
   where id = p.id returning * into p;
  return p;
end $$;

-- Buyer only: remove the companion.
create or replace function trippass.remove_companion(p_user uuid, p_trip text)
returns trippass.passes language plpgsql security definer set search_path = trippass, pg_temp as $$
declare p trippass.passes;
begin
  update passes set companion_id = null, companion_trip = null, updated_at = now()
   where user_id = p_user and trip_ref = p_trip and status = 'active' returning * into p;
  if not found then raise exception 'tp_no_pass'; end if;
  return p;
end $$;

revoke all on function trippass.invite_code(uuid, text, boolean), trippass.join_pass(uuid, text, text, timestamptz),
  trippass.remove_companion(uuid, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function trippass.invite_code(uuid, text, boolean), trippass.join_pass(uuid, text, text, timestamptz), trippass.remove_companion(uuid, text) from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on all functions in schema trippass to service_role';
  end if;
end $$;
