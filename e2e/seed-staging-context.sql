-- The target database's own reference rows for e2e/seed-staging-students.mjs, as one JSON value.
-- Run it on the target (staging through the Supabase MCP, or a local copy) and save the "j" value as the context file.
-- Read-only.
select json_build_object(
  -- Real employers (not the AI-interview employer) that finished onboarding and have an open project.
  'employers', (
    select json_agg(json_build_object(
      'id', e.id, 'co', e.company_name, 'country', e.country,
      'projects', (select json_agg(json_build_object('id', p.id, 'name', p.project_name, 'ft', coalesce(p.full_time_offer, false)) order by p.created_at)
                     from projects p where p.employer_id = e.id and p.status in ('published', 'active'))
    ) order by e.created_at)
    from employers e
    where e.id <> 'admin' and lower(coalesce(e.company_email, '')) <> 'ai-interview@findtern.ai'
      and e.onboarding_completed and e.is_active
      and exists (select 1 from projects p where p.employer_id = e.id and p.status in ('published', 'active'))
  ),
  -- Colleges with their own intern seat code (the code a college student redeems).
  'colleges', (
    select json_agg(json_build_object(
      'id', c.id, 'name', c.name, 'city', c.city, 'state', c.state,
      'promo', (select json_build_object('id', pc.id, 'code', pc.code) from promo_codes pc
                 where pc.college_id = c.id and pc.applies_to = 'intern' and pc.is_active order by pc.created_at limit 1)
    ) order by c.created_at)
    from colleges c where c.is_active
  ),
  -- A finished drive with at least one employer that completed it: drive offers and meetings hang off it.
  'drive', (
    select json_build_object('id', d.id, 'college', d.college_id, 'start', d.starts_at, 'end', d.ends_at,
      'employers', (select json_agg(x.employer_id) from college_drive_employers x where x.drive_id = d.id and x.status = 'completed'))
    from college_drives d
    where d.ends_at < now() and exists (select 1 from college_drive_employers x where x.drive_id = d.id and x.status = 'completed')
      and exists (select 1 from promo_codes pc where pc.college_id = d.college_id and pc.applies_to = 'intern' and pc.is_active)
    order by (select count(*) from college_drive_employers x where x.drive_id = d.id and x.status = 'completed') desc, d.ends_at desc
    limit 1
  ),
  'admin', (select id from admins where role = 'super_admin' order by created_at limit 1),
  'consent', (select json_build_object('v', notice_version, 'h', notice_hash, 'p', purposes) from college_consents
               where notice_version like 'college-code%' order by granted_at desc nulls last limit 1),
  'fee', coalesce((select (value #>> '{}')::int from platform_settings where key = 'intern_activation_fee_minor'), 249900)
) as j;
