begin;

create table public.household_snapshots (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  updated_at timestamptz not null,
  document jsonb not null check (
    jsonb_typeof(document) = 'object'
    and document @> '{"schemaVersion":1,"step":3}'::jsonb
    and octet_length(document::text) <= 4194304
  )
);

alter table public.household_snapshots enable row level security;
revoke all on public.household_snapshots from public, anon, authenticated;
grant select on public.household_snapshots to authenticated;
create policy read_own_snapshot on public.household_snapshots
  for select to authenticated using ((select auth.uid()) = owner_id);

-- The client can neither supply owner_id nor write directly to the table.
create function public.publish_household_snapshot(expected_revision integer, payload jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  account uuid := auth.uid();
  next_revision integer;
begin
  if account is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if expected_revision = 0 then
    insert into public.household_snapshots(owner_id,revision,updated_at,document)
      values(account,1,statement_timestamp(),payload)
      on conflict (owner_id) do nothing
      returning revision into next_revision;
  else
    update public.household_snapshots as saved
      set revision=saved.revision+1,updated_at=statement_timestamp(),document=payload
      where saved.owner_id=account and saved.revision=expected_revision
      returning saved.revision into next_revision;
  end if;
  if next_revision is null then
    raise exception 'Snapshot changed' using errcode = '40001';
  end if;
  return next_revision;
end;
$$;

revoke all on function public.publish_household_snapshot(integer,jsonb) from public, anon, authenticated;
grant execute on function public.publish_household_snapshot(integer,jsonb) to authenticated;
commit;
