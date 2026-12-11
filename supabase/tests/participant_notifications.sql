-- Verify audiences and shared read state using disposable team and staff records.
begin;

do $$
declare
  unpaid uuid := gen_random_uuid();
  verified uuid := gen_random_uuid();
  general_notice uuid := gen_random_uuid();
  verified_notice uuid := gen_random_uuid();
  general_id text := 'announcement:' || general_notice;
  verified_id text := 'announcement:' || verified_notice;
  result_notice uuid;
  listing jsonb;
begin
  insert into public.teams (id, status_token, name, captain_email, college, access_hash, payment_status,
                            payment_wave, payment_deadline)
  values (unpaid, gen_random_uuid(), 'Notifications Team One', 'notices-one@example.com', 'SRM', unpaid::text,
          'not_due', 'primary', now() + interval '24 hours'),
         (verified, gen_random_uuid(), 'Notifications Team Two', 'notices-two@example.com', 'SRM', verified::text,
          'approved', null, null);

  insert into public.announcements (id, title, body, audience, important, scheduled_at)
  values (general_notice, 'General', 'Everyone registered', 'registered', true, now()),
         (verified_notice, 'Verified', 'Payment verified', 'verified', false, now()),
         (gen_random_uuid(), 'Staff only', 'Organizers only', 'organizers', false, now()),
         (gen_random_uuid(), 'Judges only', 'Judges only', 'judges', false, now()),
         (gen_random_uuid(), 'Draft', 'Unpublished', 'registered', false, null),
         (gen_random_uuid(), 'Future notice', 'Unpublished', 'registered', false, now() + interval '1 day');
  set local role service_role;
  assert public.publish_due_announcements() = 4, 'the worker role can publish only due notices';
  reset role;

  assert (select array_agg(id) = array[general_id] from public.visible_participant_notifications(unpaid)),
    'only the published registered notice is visible to an unpaid team';
  assert (select count(*) = 2 from public.visible_participant_notifications(verified)), 'verified audience can see both notices';
  assert (select important from public.visible_participant_notifications(verified) where id = general_id),
    'important status reaches the team';
  assert not public.set_participant_notification_read(unpaid, verified_id, true), 'ineligible teams cannot mark a verified notice';
  assert public.set_participant_notification_read(unpaid, general_id, true), 'mark a visible notice as read';
  assert public.set_participant_notification_read(unpaid, general_id, true), 'repeated writes are safe';
  assert (public.list_participant_notifications(unpaid, 0, false, 0)->>'unread')::int = 0, 'unread count updates';
  assert (public.list_participant_notifications(verified, 0, false, 0)->>'unread')::int = 2, 'read state is isolated by team';
  assert public.set_participant_notification_read(unpaid, general_id, false), 'mark a notice unread again';

  insert into public.email_jobs (team_id, kind) values (unpaid, 'round_selected') returning id into result_notice;
  assert not exists (select 1 from public.visible_participant_notifications(unpaid) where kind in ('result', 'payment')),
    'selection and reminders remain hidden until results publish';
  update public.round_settings set results_published_at = now() where singleton;
  assert exists (select 1 from public.visible_participant_notifications(unpaid)
    where kind = 'result' and id = 'event:' || result_notice), 'selection appears before email delivery';
  assert exists (select 1 from public.visible_participant_notifications(unpaid) where kind = 'payment' and deadline is not null),
    'an upcoming payment cutoff appears for an eligible team';
  assert not exists (select 1 from public.visible_participant_notifications(verified) where kind in ('result', 'payment')),
    'other teams cannot see private selection or payment information';

  update public.round_settings
  set round_one_closes_at = round_one_closes_at + interval '1 hour',
      final_opens_at = now() + interval '1 day', final_closes_at = now() + interval '2 days'
  where singleton;
  assert (select count(*) = 1 from public.visible_participant_notifications(unpaid) where kind = 'schedule'),
    'the general schedule update reaches unpaid teams';
  assert (select count(*) = 2 from public.visible_participant_notifications(verified) where kind = 'schedule'),
    'the final schedule update reaches verified teams';

  perform public.mark_participant_notifications_read(unpaid);
  listing := public.list_participant_notifications(unpaid, 0, true, 20);
  assert listing->'items' = '[]'::jsonb and (listing->>'unread')::int = 0, 'mark all clears the unread list';
  assert not has_function_privilege('anon', 'public.visible_participant_notifications(uuid)', 'EXECUTE'),
    'direct browser callers cannot query private notifications';
end
$$;

rollback;
