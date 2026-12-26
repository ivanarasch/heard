-- Lets people share the details of their listens. Paste into Supabase: SQL Editor, New query, Run.
-- Only for databases made before this update. It changes nothing already saved, and is safe to run twice.

alter table public.albums add column if not exists details jsonb not null default '{}' check (length(details::text) <= 1000000);

create or replace function public.save_log(p_data jsonb, p_base int, p_albums jsonb, p_layouts jsonb)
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
