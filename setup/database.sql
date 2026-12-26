-- Heard database. Paste all of this into Supabase: SQL Editor, New query, Run. Run it once.
--
-- Public:  profiles (name, bio, photo, wall arrangement) and albums (ratings, reviews, listens).
--          The site leaves out whatever a person has switched to private, so it never gets there.
-- Private: vaults (your whole log, including everything you keep private).
-- Recommendations are seen only by the two people involved.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 40),
  bio text not null default '' check (char_length(bio) <= 140),
  photo text not null default '' check (photo = '' or (photo ~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' and length(photo) <= 40000)),
  layouts jsonb not null default '{}' check (length(layouts::text) <= 400000),
  created_at timestamptz not null default now()
);

create table public.albums (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,60}$'),
  deezer_id bigint,
  artist_id bigint,
  title text not null check (char_length(title) between 1 and 300),
  artist text not null default '' check (char_length(artist) <= 300),
  year text not null default '' check (char_length(year) <= 10),
  -- Only Deezer's covers or an uploaded picture, so nobody can point a cover at a tracking server.
  cover text not null default '' check (cover = '' or cover ~ '^https://[a-z0-9-]+\.dzcdn\.net/' or (cover like 'data:image/jpeg;base64,%' and length(cover) <= 300000)),
  rating numeric check (rating between 1 and 10),
  thinking boolean not null default false,
  review text not null default '' check (char_length(review) <= 5000),
  listens int not null default 1 check (listens between 1 and 100000),
  details jsonb not null default '{}' check (length(details::text) <= 1000000),
  primary key (user_id, id)
);
create index albums_by_deezer on public.albums (deezer_id);

create table public.vaults (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  data jsonb not null check (length(data::text) <= 20000000),
  rev int not null default 1
);

create table public.blocks (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  primary key (user_id, blocked_id)
);

create table public.recs (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  deezer_id bigint,
  artist_id bigint,
  title text not null check (char_length(title) between 1 and 300),
  artist text not null default '' check (char_length(artist) <= 300),
  cover text not null default '' check (cover = '' or cover ~ '^https://[a-z0-9-]+\.dzcdn\.net/' or (cover like 'data:image/jpeg;base64,%' and length(cover) <= 300000)),
  created_at timestamptz not null default now(),
  seen boolean not null default false,
  hidden boolean not null default false,
  unique (from_id, to_id, title, artist)
);
create index recs_inbox on public.recs (to_id, created_at desc);

-- Start from nothing, then allow only what the site needs.
revoke all on public.profiles, public.albums, public.vaults, public.blocks, public.recs from anon, authenticated;
alter table public.profiles enable row level security;
alter table public.albums enable row level security;
alter table public.vaults enable row level security;
alter table public.blocks enable row level security;
alter table public.recs enable row level security;

grant select on public.profiles, public.albums to anon, authenticated;
grant insert (id, username, name, bio, photo), update (username, name, bio, photo, layouts) on public.profiles to authenticated;
grant insert, update, delete on public.albums to authenticated;
grant select, insert, update on public.vaults to authenticated;
grant select, insert, delete on public.blocks to authenticated;
grant select (id, to_id, deezer_id, title, artist) on public.recs to authenticated;

create policy "anyone can see profiles" on public.profiles for select using (true);
create policy "make your own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "edit your own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy "anyone can see walls" on public.albums for select using (true);
create policy "add to your own wall" on public.albums for insert to authenticated with check (user_id = auth.uid());
create policy "edit your own wall" on public.albums for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "remove from your own wall" on public.albums for delete to authenticated using (user_id = auth.uid());

create policy "only you see your log" on public.vaults for select to authenticated using (user_id = auth.uid());
create policy "only you start your log" on public.vaults for insert to authenticated with check (user_id = auth.uid());
create policy "only you change your log" on public.vaults for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "see who you blocked" on public.blocks for select to authenticated using (user_id = auth.uid());
create policy "block someone" on public.blocks for insert to authenticated with check (user_id = auth.uid());
create policy "unblock someone" on public.blocks for delete to authenticated using (user_id = auth.uid());

create policy "see what you sent" on public.recs for select to authenticated using (from_id = auth.uid());

-- Saves the private log and the public wall together. Returns the new revision,
-- or -1 if another device saved first (the site then combines the two and tries again).
create function public.save_log(p_data jsonb, p_base int, p_albums jsonb, p_layouts jsonb)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  new_rev int;
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_base = 0 then
    insert into public.vaults (user_id, data) values (me, p_data) on conflict (user_id) do nothing returning rev into new_rev;
  else
    update public.vaults set data = p_data, rev = rev + 1 where user_id = me and rev = p_base returning rev into new_rev;
  end if;
  if new_rev is null then return -1; end if;

  delete from public.albums a where a.user_id = me
    and not exists (select 1 from jsonb_array_elements(p_albums) x where x ->> 'id' = a.id);
  insert into public.albums (user_id, id, deezer_id, artist_id, title, artist, year, cover, rating, thinking, review, listens, details)
    select me, x.id, x.deezer_id, x.artist_id, x.title, x.artist, x.year, x.cover, x.rating, x.thinking, x.review, x.listens, coalesce(x.details, '{}')
    from jsonb_to_recordset(p_albums) as x (id text, deezer_id bigint, artist_id bigint, title text, artist text, year text,
      cover text, rating numeric, thinking boolean, review text, listens int, details jsonb)
  on conflict (user_id, id) do update set deezer_id = excluded.deezer_id, artist_id = excluded.artist_id, title = excluded.title,
    artist = excluded.artist, year = excluded.year, cover = excluded.cover, rating = excluded.rating, thinking = excluded.thinking,
    review = excluded.review, listens = excluded.listens, details = excluded.details;
  update public.profiles set layouts = p_layouts where id = me;
  return new_rev;
end $$;

-- Sends a recommendation. Being blocked looks the same as sent, so blocking stays private.
create function public.send_rec(p_username text, p_album jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  them uuid;
  made bigint;
begin
  if me is null or not exists (select 1 from public.profiles where id = me) then raise exception 'not signed in'; end if;
  select id into them from public.profiles where username = lower(p_username);
  if them is null then return 'nobody'; end if;
  if them = me then return 'self'; end if;
  if (select count(*) from public.recs where from_id = me and created_at > now() - interval '1 day') >= 50 then return 'limit'; end if;
  insert into public.recs (from_id, to_id, deezer_id, artist_id, title, artist, cover, hidden)
    values (me, them, (p_album ->> 'deezer_id')::bigint, (p_album ->> 'artist_id')::bigint, p_album ->> 'title',
      coalesce(p_album ->> 'artist', ''), coalesce(p_album ->> 'cover', ''),
      exists (select 1 from public.blocks where user_id = them and blocked_id = me))
    on conflict do nothing returning id into made;
  return case when made is null then 'already' else 'sent' end;
end $$;

create function public.inbox()
returns table (id bigint, deezer_id bigint, artist_id bigint, title text, artist text, cover text, seen boolean,
  created_at timestamptz, from_id uuid, username text, name text, photo text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.deezer_id, r.artist_id, r.title, r.artist, r.cover, r.seen, r.created_at, p.id, p.username, p.name, p.photo
  from public.recs r join public.profiles p on p.id = r.from_id
  where r.to_id = auth.uid() and not r.hidden
    and not exists (select 1 from public.blocks b where b.user_id = auth.uid() and b.blocked_id = r.from_id)
  order by r.created_at desc limit 100
$$;

create function public.inbox_seen() returns void language sql security definer set search_path = '' as $$
  update public.recs set seen = true where to_id = auth.uid() and not seen
$$;

create function public.hide_rec(p_id bigint) returns void language sql security definer set search_path = '' as $$
  update public.recs set hidden = true where id = p_id and to_id = auth.uid()
$$;

-- Removes the login and, with it, everything above that belongs to the person.
create function public.delete_account() returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid()
$$;

revoke execute on function public.save_log(jsonb, int, jsonb, jsonb), public.send_rec(text, jsonb), public.inbox(),
  public.inbox_seen(), public.hide_rec(bigint), public.delete_account() from public, anon;
grant execute on function public.save_log(jsonb, int, jsonb, jsonb), public.send_rec(text, jsonb), public.inbox(),
  public.inbox_seen(), public.hide_rec(bigint), public.delete_account() to authenticated;
