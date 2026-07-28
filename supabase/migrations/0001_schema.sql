-- WC 2026 Prediction Game — complete schema (consolidated).
--
-- This single file replaces the previous 0001..0015 migration chain, where several
-- migrations only rewrote policies created by earlier ones (group_predictions write
-- policies were redefined 4 times, knockout_round_writable twice, kp_select_member
-- twice) or backfilled schema drift. What remains here is the FINAL state only.
--
-- IDEMPOTENT AND NON-DESTRUCTIVE: safe to run on a fresh project *and* on the existing
-- production database. Tables use CREATE TABLE IF NOT EXISTS, later-added columns are
-- re-asserted with ADD COLUMN IF NOT EXISTS (a no-op where they already exist), and
-- every policy is dropped-if-exists then recreated. No DROP TABLE / DELETE / TRUNCATE:
-- no row is ever touched. Run the whole file as one script — the SQL editor wraps it
-- in a single transaction, so policies are never briefly missing.

-- ===========================================================================
-- Tables
-- ===========================================================================

create table if not exists rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code char(6) unique not null,
  created_by uuid references auth.users(id),
  tiers jsonb not null default '{}',
  groups_locked boolean default false,
  tiers_locked boolean default false,
  knockout_locked jsonb default '{}',
  created_at timestamptz default now()
);

create table if not exists room_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  user_id uuid references auth.users(id),
  display_name text not null,
  email text,
  is_admin boolean default false,
  onboarding_done boolean not null default false,
  created_at timestamptz default now(),
  unique(room_id, user_id)
);

create table if not exists bucket_picks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  user_id uuid references auth.users(id),
  tier text not null,
  team text not null,
  unique(room_id, user_id, tier)
);

create table if not exists team_progress (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  team text not null,
  round text not null,
  unique(room_id, team)
);

create table if not exists group_predictions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  user_id uuid references auth.users(id),
  group_letter char(1) not null,
  first_place text not null,
  second_place text not null,
  unique(room_id, user_id, group_letter)
);

create table if not exists group_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  group_letter char(1) not null,
  first_place text,
  second_place text,
  unique(room_id, group_letter)
);

-- Live group-stage standings, synced from the football-data provider.
create table if not exists group_standings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  group_letter char(1) not null,
  position int not null,
  team text not null,
  played int not null default 0,
  won int not null default 0,
  drawn int not null default 0,
  lost int not null default 0,
  goals_for int not null default 0,
  goals_against int not null default 0,
  goal_diff int not null default 0,
  points int not null default 0,
  updated_at timestamptz default now(),
  unique(room_id, group_letter, position)
);

create table if not exists knockout_matches (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  round text not null,
  team1 text not null,
  team2 text not null,
  team1_score integer,
  team2_score integer,
  winner text,
  match_order int default 0,
  kickoff_at timestamptz,
  -- NULL never conflicts in a unique index, so manually-entered matches
  -- (api_fixture_id = NULL) coexist with API-synced ones.
  api_fixture_id int,
  created_at timestamptz default now()
);

create table if not exists knockout_predictions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references rooms(id) on delete cascade,
  user_id uuid references auth.users(id),
  match_id uuid references knockout_matches(id) on delete cascade,
  predicted_winner text not null,
  predicted_team1_score integer,
  predicted_team2_score integer,
  unique(room_id, user_id, match_id)
);

-- Outcome of a /api/sync-results run. Written only in write mode by the
-- service-role client (which bypasses RLS); dry-run persists nothing.
create table if not exists api_sync_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  room_id uuid references rooms(id) on delete cascade,
  provider text not null default 'football-data',
  mode text not null check (mode in ('dry_run', 'write')),
  status text not null check (status in ('success', 'warning', 'error')),
  summary jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  unmapped_teams jsonb not null default '[]'::jsonb,
  writes jsonb not null default '{}'::jsonb,
  error_message text
);

-- ---------------------------------------------------------------------------
-- Columns added after the tables first shipped. CREATE TABLE IF NOT EXISTS is a
-- no-op on an existing database, so these must be re-asserted separately for the
-- production schema to converge. All nullable / defaulted -> no table rewrite.
-- ---------------------------------------------------------------------------

alter table rooms
  add column if not exists tiers_locked boolean default false;

alter table room_members
  add column if not exists email text,
  add column if not exists onboarding_done boolean not null default false;

alter table knockout_matches
  add column if not exists team1_score integer,
  add column if not exists team2_score integer,
  add column if not exists kickoff_at timestamptz,
  add column if not exists api_fixture_id int;

alter table knockout_predictions
  add column if not exists predicted_team1_score integer,
  add column if not exists predicted_team2_score integer;

-- ===========================================================================
-- Indexes
-- ===========================================================================

create unique index if not exists knockout_matches_api_id_idx
  on knockout_matches (room_id, api_fixture_id);

create index if not exists api_sync_logs_room_created_idx
  on api_sync_logs (room_id, created_at desc);

-- NOTE: production may still carry idx_group_predictions_room_user_group, added
-- defensively by the old 0012. It duplicates the UNIQUE(room_id, user_id, group_letter)
-- constraint above and is intentionally not recreated here. Dropping it is optional.

-- ===========================================================================
-- Row Level Security
-- ===========================================================================

alter table rooms                enable row level security;
alter table room_members         enable row level security;
alter table bucket_picks         enable row level security;
alter table team_progress        enable row level security;
alter table group_predictions    enable row level security;
alter table group_results        enable row level security;
alter table group_standings      enable row level security;
alter table knockout_matches     enable row level security;
alter table knockout_predictions enable row level security;
alter table api_sync_logs        enable row level security;

-- ===========================================================================
-- Helper functions (SECURITY DEFINER so policies can read membership without
-- recursing through RLS)
-- ===========================================================================

create or replace function is_member(_room uuid) returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from room_members
    where room_id = _room and user_id = auth.uid()
  );
$$;

create or replace function is_admin(_room uuid) returns boolean
language sql stable security definer as $$
  select exists (
    select 1 from room_members
    where room_id = _room and user_id = auth.uid() and is_admin = true
  );
$$;

create or replace function onboarding_done_for_user(_room_id uuid) returns boolean
language sql stable security definer as $$
  select coalesce(
    (select onboarding_done from room_members where room_id = _room_id and user_id = auth.uid()),
    false
  );
$$;

-- Marks onboarding complete without exposing the rest of the row to the client.
create or replace function mark_onboarding_done(_room_id uuid)
returns void language sql security definer as $$
  update room_members
  set onboarding_done = true
  where room_id = _room_id and user_id = auth.uid();
$$;

-- True only when a knockout prediction for (_room, _match) may still be written:
-- the match must belong to that room, its round must not be manually locked, and
-- kickoff must be more than one hour away.
--
-- Lock semantics: "<round>": true -> not writable; "<round>": false or key absent
-- (NULL ->> yields NULL) -> writable.
-- Cross-room safety: the join requires km.id = _match AND km.room_id = _room, so a
-- prediction pointing at another room's match (or a missing match) finds no row and
-- the write is blocked.
create or replace function knockout_round_writable(_room uuid, _match uuid)
returns boolean
language sql stable security definer as $$
  select exists (
    select 1
    from knockout_matches km
    join rooms r on r.id = km.room_id
    where km.id = _match
      and km.room_id = _room
      and coalesce((r.knockout_locked ->> km.round)::boolean, false) = false
      and (km.kickoff_at is null or now() < km.kickoff_at - interval '1 hour')
  );
$$;

-- ===========================================================================
-- Policies
--
-- Every policy is dropped first so this file can be re-run to reset RLS to a known
-- state. Obsolete names from the old chain are dropped too, so a database that ran
-- the previous migrations converges exactly onto this definition.
-- ===========================================================================

-- --- rooms ------------------------------------------------------------------
-- Any authenticated user can read rooms: needed to find the room by code before
-- becoming a member. This supersedes the old member-scoped "rooms_select_member"
-- (permissive policies OR together, so that one could never grant anything extra);
-- it is dropped rather than kept, to avoid two policies describing one rule.
drop policy if exists "rooms_select_member" on rooms;
drop policy if exists "rooms_select_authed" on rooms;
drop policy if exists "rooms_insert_auth"   on rooms;
drop policy if exists "rooms_update_admin"  on rooms;

create policy "rooms_select_authed" on rooms for select to authenticated using (true);
create policy "rooms_insert_auth"   on rooms for insert with check (auth.uid() = created_by);
create policy "rooms_update_admin"  on rooms for update using (is_admin(id));

-- --- room_members -----------------------------------------------------------
drop policy if exists "members_select_self_or_member" on room_members;
drop policy if exists "members_insert_self"           on room_members;
drop policy if exists "members_update_admin"          on room_members;

create policy "members_select_self_or_member" on room_members for select using (
  user_id = auth.uid() or is_member(room_id)
);

-- A user may insert only their own membership, and only as a non-admin —
-- otherwise anyone could self-insert is_admin = true and take over a room.
-- coalesce() treats an omitted/NULL is_admin as false (allowed).
-- Promotion must go through a trusted path (admin UPDATE below); never trust a
-- client-supplied admin flag.
create policy "members_insert_self" on room_members for insert with check (
  user_id = auth.uid()
  and coalesce(is_admin, false) = false
);

create policy "members_update_admin" on room_members for update using (is_admin(room_id));

-- --- bucket_picks -----------------------------------------------------------
-- Writable only until the member completes onboarding.
drop policy if exists "bucket_select_member" on bucket_picks;
drop policy if exists "bucket_write_self"    on bucket_picks;
drop policy if exists "bucket_update_self"   on bucket_picks;
drop policy if exists "bucket_delete_self"   on bucket_picks;

create policy "bucket_select_member" on bucket_picks for select using (is_member(room_id));
create policy "bucket_write_self" on bucket_picks for insert with check (
  user_id = auth.uid() and is_member(room_id)
  and not onboarding_done_for_user(room_id)
);
create policy "bucket_update_self" on bucket_picks for update using (
  user_id = auth.uid() and not onboarding_done_for_user(room_id)
);
create policy "bucket_delete_self" on bucket_picks for delete using (
  user_id = auth.uid() and not onboarding_done_for_user(room_id)
);

-- --- team_progress ----------------------------------------------------------
drop policy if exists "tp_select_member" on team_progress;
drop policy if exists "tp_write_admin"   on team_progress;
drop policy if exists "tp_update_admin"  on team_progress;
drop policy if exists "tp_delete_admin"  on team_progress;

create policy "tp_select_member" on team_progress for select using (is_member(room_id));
create policy "tp_write_admin"   on team_progress for insert with check (is_admin(room_id));
create policy "tp_update_admin"  on team_progress for update using (is_admin(room_id));
create policy "tp_delete_admin"  on team_progress for delete using (is_admin(room_id));

-- --- group_predictions ------------------------------------------------------
drop policy if exists "gp_select_member" on group_predictions;
drop policy if exists "gp_write_self"    on group_predictions;
drop policy if exists "gp_update_self"   on group_predictions;

-- Own rows always visible; everyone else's only once groups are locked.
create policy "gp_select_member" on group_predictions for select using (
  is_member(room_id) and (
    user_id = auth.uid() or (select groups_locked from rooms where id = room_id)
  )
);

-- A member may write their own predictions while EITHER still onboarding OR
-- groups are unlocked. The onboarding branch lets a late joiner save their initial
-- picks even if the admin already locked groups; after mark_onboarding_done() only
-- the groups_locked branch remains, so an admin unlock reopens editing for everyone.
-- The upsert in the groups page turns into an UPDATE on conflict, so both policies
-- carry the same condition.
create policy "gp_write_self" on group_predictions for insert with check (
  user_id = auth.uid()
  and is_member(room_id)
  and (
    not onboarding_done_for_user(room_id)
    or not (select groups_locked from rooms where id = room_id)
  )
);
create policy "gp_update_self" on group_predictions for update using (
  user_id = auth.uid()
  and is_member(room_id)
  and (
    not onboarding_done_for_user(room_id)
    or not (select groups_locked from rooms where id = room_id)
  )
);

-- --- group_results ----------------------------------------------------------
drop policy if exists "gr_select_member" on group_results;
drop policy if exists "gr_write_admin"   on group_results;
drop policy if exists "gr_update_admin"  on group_results;

create policy "gr_select_member" on group_results for select using (is_member(room_id));
create policy "gr_write_admin"   on group_results for insert with check (is_admin(room_id));
create policy "gr_update_admin"  on group_results for update using (is_admin(room_id));

-- --- group_standings --------------------------------------------------------
drop policy if exists "gs_select_member" on group_standings;
drop policy if exists "gs_write_admin"   on group_standings;
drop policy if exists "gs_update_admin"  on group_standings;
drop policy if exists "gs_delete_admin"  on group_standings;

create policy "gs_select_member" on group_standings for select using (is_member(room_id));
create policy "gs_write_admin"   on group_standings for insert with check (is_admin(room_id));
create policy "gs_update_admin"  on group_standings for update using (is_admin(room_id));
create policy "gs_delete_admin"  on group_standings for delete using (is_admin(room_id));

-- --- knockout_matches -------------------------------------------------------
drop policy if exists "km_select_member" on knockout_matches;
drop policy if exists "km_write_admin"   on knockout_matches;
drop policy if exists "km_update_admin"  on knockout_matches;
drop policy if exists "km_delete_admin"  on knockout_matches;

create policy "km_select_member" on knockout_matches for select using (is_member(room_id));
create policy "km_write_admin"   on knockout_matches for insert with check (is_admin(room_id));
create policy "km_update_admin"  on knockout_matches for update using (is_admin(room_id));
create policy "km_delete_admin"  on knockout_matches for delete using (is_admin(room_id));

-- --- knockout_predictions ---------------------------------------------------
drop policy if exists "kp_select_member" on knockout_predictions;
drop policy if exists "kp_write_self"    on knockout_predictions;
drop policy if exists "kp_update_self"   on knockout_predictions;

-- Own picks always visible; someone else's only once that match is locked —
-- either by the manual round lock or by the 1h-before-kickoff deadline. Same
-- "locked" definition used by knockout_round_writable() and isMatchEditable().
create policy "kp_select_member" on knockout_predictions for select using (
  is_member(room_id) and (
    user_id = auth.uid()
    or coalesce(((select knockout_locked from rooms where id = room_id) ->> (
      select round from knockout_matches where id = match_id
    ))::boolean, false)
    or (
      (select kickoff_at from knockout_matches where id = match_id) is not null
      and now() >= (select kickoff_at from knockout_matches where id = match_id) - interval '1 hour'
    )
  )
);

create policy "kp_write_self" on knockout_predictions for insert with check (
  user_id = auth.uid()
  and is_member(room_id)
  and knockout_round_writable(room_id, match_id)
);

-- The lock check sits in both clauses: `using` blocks editing a pick in a
-- now-locked round, `with check` blocks moving a pick into a locked or
-- cross-room match.
create policy "kp_update_self" on knockout_predictions for update
using (
  user_id = auth.uid()
  and knockout_round_writable(room_id, match_id)
)
with check (
  user_id = auth.uid()
  and knockout_round_writable(room_id, match_id)
);

-- --- api_sync_logs ----------------------------------------------------------
-- Read: admins of the row's room only. No insert/update/delete policy on purpose —
-- with RLS on and no permissive policy, anon/authenticated cannot write; inserts
-- come exclusively from the service-role key, which bypasses RLS.
drop policy if exists "asl_select_admin" on api_sync_logs;

create policy "asl_select_admin" on api_sync_logs for select using (is_admin(room_id));
