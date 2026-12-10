-- ITERA guests (D-19): an app can be opened to everyone with an ITERA email, members or not.
--
-- A super admin adds an access rule whose subject is an email domain ("itera.ac.id" covers every
-- *.itera.ac.id address, e.g. if.itera.ac.id, student.itera.ac.id). Members whose email is in that
-- domain get the app role like any other rule. Someone who is not a member signs in with Google
-- (PI-CORE checks the email) and PI-CORE makes them a GUEST: an Auth user without a members row and
-- without a password, listed in public.app_guests. Guests never use PI-CORE itself (no members row:
-- every PI-CORE policy and page needs one) and get only the roles of matching email-domain rules.
--
--   private.email_in_domain()     the one domain check (same rule as emailInDomain in src/lib/guests.ts)
--   private.app_rules_matching()  + email-domain rules for members
--   public.app_guests             one row per guest; super admins block or unblock
--   private.current_guest_id()    the caller's guest row (not blocked, not a member)
--   public.my_app_roles()         members' roles + guests' roles
--   public.my_app_identity()      for apps: who the caller is (member or guest, id, name, email)
--   public.app_guest_holders()    for the Integrations page (admins only)

-- ---------------------------------------------------------------------------------------------
-- Email-domain rules
-- ---------------------------------------------------------------------------------------------

-- Only ITERA domains can ever be opened (owner decision): itera.ac.id itself or one of its subdomains.
alter table public.app_access_rules
  add column email_domain text
    constraint app_access_rules_email_domain_itera
    check (email_domain is null or email_domain ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*itera\.ac\.id$');

alter table public.app_access_rules drop constraint app_access_rules_subject_type_check;
alter table public.app_access_rules add constraint app_access_rules_subject_type_check
  check (subject_type in ('member', 'role', 'position', 'org_unit', 'email_domain'));

alter table public.app_access_rules drop constraint app_access_rules_subject_shape;
alter table public.app_access_rules add constraint app_access_rules_subject_shape check (
     (subject_type = 'member'       and member_id is not null and role_id is null and position_id is null and org_unit_id is null and email_domain is null and not include_child_units)
  or (subject_type = 'role'         and role_id is not null and member_id is null and position_id is null and org_unit_id is null and email_domain is null and not include_child_units)
  or (subject_type = 'position'     and position_id is not null and member_id is null and role_id is null and org_unit_id is null and email_domain is null and not include_child_units)
  or (subject_type = 'org_unit'     and org_unit_id is not null and member_id is null and role_id is null and position_id is null and email_domain is null)
  or (subject_type = 'email_domain' and email_domain is not null and member_id is null and role_id is null and position_id is null and org_unit_id is null and not include_child_units)
);

drop index public.app_access_rules_no_duplicates;
create unique index app_access_rules_no_duplicates on public.app_access_rules (
  app_key, app_role_key, subject_type,
  coalesce(member_id::text, role_id::text, position_id::text, org_unit_id::text, email_domain), include_child_units
);

grant insert (email_domain) on public.app_access_rules to authenticated;

-- True when p_email's domain is p_domain or a subdomain of it. "x@itera.ac.id" and "x@if.itera.ac.id"
-- are in "itera.ac.id"; "x@bukanitera.ac.id" is not.
create function private.email_in_domain(p_email text, p_domain text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(
    p_email ~ '^[^@\s]+@[^@\s]+$'
    and (lower(split_part(p_email, '@', 2)) = p_domain
         or right(lower(split_part(p_email, '@', 2)), char_length(p_domain) + 1) = '.' || p_domain),
    false)
$$;
revoke all on function private.email_in_domain(text, text) from public, anon, authenticated;

-- Same as before, plus email-domain rules (matched on the member's own email).
create or replace function private.app_rules_matching(p_app text, p_member_id uuid)
returns table (rule_id uuid, app_role_key text)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.app_role_key
  from public.app_access_rules r
  join public.members m on m.id = p_member_id and m.is_active
  where r.app_key = p_app
    and r.is_enabled
    and (
      (r.subject_type = 'member' and r.member_id = m.id)
      or (r.subject_type = 'email_domain' and private.email_in_domain(m.email, r.email_domain))
      or exists (
        select 1
        from public.assignments a
        join public.periods p on p.id = a.period_id and p.is_active
        join public.org_units u on u.id = a.org_unit_id
        where a.member_id = m.id
          and (
            (r.subject_type = 'role' and exists (
              select 1 from public.position_roles pr
              where pr.position_id = a.position_id and pr.role_id = r.role_id))
            or (r.subject_type = 'position' and a.position_id = r.position_id)
            or (r.subject_type = 'org_unit'
                and (a.org_unit_id = r.org_unit_id or (r.include_child_units and u.parent_id = r.org_unit_id)))
          )
      )
    )
$$;
revoke all on function private.app_rules_matching(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Guests
-- ---------------------------------------------------------------------------------------------

-- Rows are written by PI-CORE's server (service role) when Google proves an ITERA email; nobody
-- inserts or deletes through the API. full_name comes from Google, not from user_metadata (which the
-- user can change).
create table public.app_guests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null unique references auth.users (id) on delete cascade,
  email           text not null unique
                    check (email = lower(btrim(email))
                           and email ~ '^[^@\s]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*itera\.ac\.id$'),
  full_name       text check (full_name is null or char_length(full_name) <= 120),
  first_app_key   text references public.apps (key) on delete set null,
  is_blocked      boolean not null default false,
  last_sign_in_at timestamptz,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid
);

create trigger app_guests_stamp before insert or update on public.app_guests
  for each row execute function private.stamp_row();
-- Sign-ins update last_sign_in_at; only creation, blocking and removal are worth an audit row.
create trigger app_guests_audit after insert or delete or update of is_blocked on public.app_guests
  for each row execute function private.write_audit_log();

grant select on public.app_guests to authenticated;
grant update (is_blocked) on public.app_guests to authenticated;
alter table public.app_guests enable row level security;
create policy app_guests_select on public.app_guests for select to authenticated
  using ((select private.is_admin()));
create policy app_guests_update on public.app_guests for update to authenticated
  using ((select private.is_super_admin())) with check ((select private.is_super_admin()));

-- The caller's guest row: not blocked, and not (any longer) a member. A members row always wins, so a
-- deactivated member with an ITERA email cannot come back in as a guest.
create function private.current_guest_id()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select g.id from public.app_guests g
  where g.user_id = (select auth.uid())
    and not g.is_blocked
    and not exists (select 1 from public.members m where m.user_id = g.user_id)
$$;
revoke all on function private.current_guest_id() from public, anon, authenticated;

-- The enabled email-domain rules of p_app that match the guest (blocked guests match nothing).
create function private.app_rules_for_guest(p_app text, p_guest_id uuid)
returns table (rule_id uuid, app_role_key text)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.app_role_key
  from public.app_access_rules r
  join public.app_guests g on g.id = p_guest_id and not g.is_blocked
  where r.app_key = p_app
    and r.is_enabled
    and r.subject_type = 'email_domain'
    and private.email_in_domain(g.email, r.email_domain)
    and not exists (select 1 from public.members m where m.user_id = g.user_id)
$$;
revoke all on function private.app_rules_for_guest(text, uuid) from public, anon, authenticated;

-- For apps: the caller's roles in p_app, member or guest (sorted, no duplicates; empty when none).
create or replace function public.my_app_roles(p_app text)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct x.app_role_key order by x.app_role_key), '{}')
  from (
    select app_role_key from private.app_rules_for_member(p_app, private.current_member_id())
    union all
    select app_role_key from private.app_rules_for_guest(p_app, private.current_guest_id())
  ) x
$$;

-- For apps: who the caller is. kind = 'member' (id = members.id) or 'guest' (id = app_guests.id);
-- no row for anyone else (deactivated member, blocked guest). Authorise with my_app_roles, not this.
create function public.my_app_identity()
returns table (kind text, id uuid, full_name text, email text)
language sql stable security definer set search_path = ''
as $$
  select 'member', m.id, m.full_name, m.email
  from public.members m
  where m.user_id = (select auth.uid()) and m.is_active
  union all
  select 'guest', g.id, coalesce(nullif(btrim(g.full_name), ''), g.email), g.email
  from public.app_guests g
  where g.id = private.current_guest_id()
$$;
revoke all on function public.my_app_identity() from public, anon;
grant execute on function public.my_app_identity() to authenticated;

-- For the Integrations page: guests whose email matches an enabled email-domain rule of p_app,
-- blocked ones included (so they can be unblocked), with the roles that rule gives. Admins only.
create function public.app_guest_holders(p_app text)
returns table (guest_id uuid, full_name text, email text, is_blocked boolean, last_sign_in_at timestamptz,
               app_role_keys text[])
language sql stable security definer set search_path = ''
as $$
  select g.id, g.full_name, g.email, g.is_blocked, g.last_sign_in_at,
         array_agg(distinct r.app_role_key order by r.app_role_key)
  from public.app_guests g
  join public.app_access_rules r
    on r.app_key = p_app and r.is_enabled and r.subject_type = 'email_domain'
   and private.email_in_domain(g.email, r.email_domain)
  where private.is_admin()
    and not exists (select 1 from public.members m where m.user_id = g.user_id)
  group by g.id
  order by g.last_sign_in_at desc nulls last, g.email
$$;
revoke all on function public.app_guest_holders(text) from public, anon;
grant execute on function public.app_guest_holders(text) to authenticated;
