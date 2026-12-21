-- ============================================================================
--  Zun Synthesis Academy (ZSA) — Part 2: Narrow SECURITY DEFINER Email RPCs
--  File: supabase/part2_email_rpcs.sql
--
--  Allows the FastAPI backend to perform unsubscribe, free-enrollment email
--  logging, and admin launch-audience lookup strictly without exposing or
--  requiring a service_role key. Safe & idempotent.
-- ============================================================================

-- 1) Public token-based unsubscribe (no login, zero PII returned).
create or replace function public.unsubscribe_by_token(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int := 0;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return false;
  end if;

  update public.profiles
  set receive_launch_emails = false,
      updated_at = now()
  where unsubscribe_token = trim(p_token);

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.unsubscribe_by_token(text) from public;
grant execute on function public.unsubscribe_by_token(text) to anon, authenticated;

-- 2) Authenticated student: record free enrollment confirmation email status.
create or replace function public.mark_free_enrollment_notified(
  p_payment_id uuid,
  p_sent       boolean,
  p_error      text default null,
  p_subject    text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.payments;
begin
  if v_uid is null then
    raise exception 'Authentication required.';
  end if;

  select * into v_row
  from public.payments
  where id = p_payment_id
    and user_id = v_uid
    and payment_method = 'free'
    and status = 'approved'
  limit 1;

  if not found then
    return false;
  end if;

  update public.payments
  set notification_sent = p_sent,
      notification_sent_at = case when p_sent then now() else null end,
      notification_error = case when p_sent then null else left(coalesce(p_error, ''), 300) end
  where id = p_payment_id;

  insert into public.email_logs (
    email_type, recipient_email, recipient_name, subject,
    related_table, related_id, status, error_message, triggered_by
  )
  values (
    'free_enrollment_confirmed',
    v_row.student_email,
    v_row.student_name,
    coalesce(nullif(trim(p_subject), ''), 'Enrollment Confirmed — ' || v_row.program_title),
    'payments',
    v_row.id::text,
    case when p_sent then 'sent' else 'failed' end,
    case when p_sent then null else left(coalesce(p_error, ''), 300) end,
    v_uid
  );

  return true;
end;
$$;

revoke all on function public.mark_free_enrollment_notified(uuid, boolean, text, text) from public;
grant execute on function public.mark_free_enrollment_notified(uuid, boolean, text, text) to authenticated;

-- 3) Admin-only launch email recipient resolver (deduplicated case-insensitively).
create or replace function public.get_launch_email_recipients(
  p_audience text default 'all_accounts'
)
returns table (
  email             text,
  full_name         text,
  unsubscribe_token text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_zsa_admin() then
    raise exception 'Admin role is required to fetch launch email recipients.';
  end if;

  if p_audience = 'past_enrolled' then
    return query
    select distinct on (lower(trim(p.email)))
      trim(p.email) as email,
      coalesce(nullif(trim(p.full_name), ''), split_part(trim(p.email), '@', 1)) as full_name,
      p.unsubscribe_token
    from public.profiles p
    where p.receive_launch_emails = true
      and p.email is not null
      and trim(p.email) like '%@%'
      and (
        exists (
          select 1 from public.payments pay
          where pay.status = 'approved'
            and lower(trim(pay.student_email)) = lower(trim(p.email))
        )
        or exists (
          select 1 from public.certificates cert
          where coalesce(cert.status, 'valid') = 'valid'
            and lower(trim(coalesce(cert.student_email, ''))) = lower(trim(p.email))
        )
      )
    order by lower(trim(p.email)), p.updated_at desc nulls last;
  else
    return query
    select distinct on (lower(trim(p.email)))
      trim(p.email) as email,
      coalesce(nullif(trim(p.full_name), ''), split_part(trim(p.email), '@', 1)) as full_name,
      p.unsubscribe_token
    from public.profiles p
    where p.receive_launch_emails = true
      and p.email is not null
      and trim(p.email) like '%@%'
    order by lower(trim(p.email)), p.updated_at desc nulls last;
  end if;
end;
$$;

revoke all on function public.get_launch_email_recipients(text) from public;
grant execute on function public.get_launch_email_recipients(text) to authenticated;
