-- Optional seed — NOT part of the schema. Run by hand only when you want players
-- to show up in the standings before their first login.
--
-- Creates the auth.users rows up front; magic-link sign-in then reuses the same
-- row, keyed by email. Idempotent: existing users are reused and the membership
-- insert is ON CONFLICT DO NOTHING.
--
-- Replace the example rows below with your own players before running. Do not
-- commit real email addresses.

do $$
declare
  _room uuid;
  _user uuid;
  rec record;
begin
  select id into _room from rooms order by created_at asc limit 1;
  if _room is null then
    raise notice 'No room found, skipping player seed.';
    return;
  end if;

  for rec in
    select * from (values
      ('Player One',   'player.one@example.com'),
      ('Player Two',   'player.two@example.com'),
      ('Player Three', 'player.three@example.com')
    ) as t(display_name, email)
  loop
    select id into _user from auth.users where lower(email) = lower(rec.email);

    if _user is null then
      _user := gen_random_uuid();
      insert into auth.users (
        id, instance_id, aud, role, email,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at
      ) values (
        _user,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        rec.email,
        now(),
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
        '{}'::jsonb,
        now(),
        now()
      );

      insert into auth.identities (
        id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(),
        _user::text,
        _user,
        jsonb_build_object('sub', _user::text, 'email', rec.email, 'email_verified', true),
        'email',
        now(),
        now(),
        now()
      );
    end if;

    insert into room_members (room_id, user_id, display_name, is_admin, onboarding_done)
    values (_room, _user, rec.display_name, false, false)
    on conflict (room_id, user_id) do nothing;
  end loop;
end $$;
