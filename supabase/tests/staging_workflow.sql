-- Run with a privileged connection to a disposable database after both migrations.
-- The assertions roll back the fixture, including settings changes.
begin;

do $$
declare
  organizer uuid := gen_random_uuid();
  first_team uuid := gen_random_uuid();
  next_team uuid := gen_random_uuid();
  extra_team uuid := gen_random_uuid();
  captain_token uuid := gen_random_uuid();
  next_token uuid := gen_random_uuid();
  first_member uuid;
  second_member uuid;
  other_member uuid;
  initial_proof uuid;
  corrected_proof uuid;
  next_proof uuid;
  expected integer := 60000;
  rules jsonb;
  details jsonb := '{
    "name":"Staging team","track":"AI / ML","eligible":true,"consent":true,
    "consentVersion":"staging","accommodationRequested":false,
    "members":[
      {"name":"Captain","email":"captain@example.com","college":"SRM","department":"CSE","academicYear":"2","rollNumber":"1","phone":"1234567890"},
      {"name":"Member","email":"member@example.com","college":"SRM","department":"CSE","academicYear":"2","rollNumber":"2","phone":"1234567891"}
    ]
  }';
  counts jsonb;
  token_hash text := repeat('1', 64);
begin
  insert into auth.users (id, email) values (organizer, organizer || '@example.com');
  insert into public.staff (user_id, role) values (organizer, 'admin');
  select jsonb_build_object(
    'amountPaise', expected, 'minTeamSize', 2, 'maxTeamSize', 4,
    'teamCapacity', count(*) + 2,
    'opensAt', floor(extract(epoch from now() - interval '1 hour') * 1000),
    'closesAt', floor(extract(epoch from now() + interval '1 hour') * 1000)
  ) into rules from public.teams;
  update public.event_settings set registration = rules where singleton;

  assert public.submit_registration(first_team, token_hash, captain_token, details, rules, 'TEST-UTR-1',
    now(), 'Bank', first_team || '/first.png', expected - 1) = 'incorrect_amount', 'wrong fee';
  assert public.submit_registration(first_team, token_hash, captain_token, details, rules, 'TEST-UTR-1',
    now(), 'Bank', first_team || '/first.png', expected) = 'received', 'registration';
  assert public.submit_registration(first_team, token_hash, captain_token, details, rules, 'TEST-UTR-1',
    now(), 'Bank', first_team || '/replay.png', expected) = 'received', 'idempotent retry';
  assert public.submit_registration(first_team, token_hash, gen_random_uuid(), details, rules, 'TEST-UTR-1',
    now(), 'Bank', first_team || '/conflict.png', expected) = 'submission_conflict', 'different status credential';
  assert (select count(*) from public.payment_proofs where team_id = first_team) = 1, 'only one initial proof';
  assert (select count(*) from public.email_jobs where team_id = first_team and kind = 'received') = 1, 'acknowledgement';
  assert (select pass_hash from public.teams where id = first_team) = token_hash, 'pass hash';
  select id into first_member from public.participants where team_id = first_team and position = 1;
  select id into second_member from public.participants where team_id = first_team and position = 2;
  assert first_member is not null and second_member is not null, 'participant roster';
  assert public.check_in_participants(first_team, organizer, array[first_member]) = 'not_eligible', 'inactive pass';

  select id into initial_proof from public.payment_proofs where team_id = first_team;
  assert public.review_payment(first_team, initial_proof, organizer, 'needs_correction', '  ') = 'invalid_review', 'correction note';
  assert public.review_payment(first_team, initial_proof, organizer, 'needs_correction', 'Check UTR') = 'needs_correction', 'correction';
  assert (select count(*) from public.email_jobs j join public.payment_reviews r on r.id = j.review_id
    where j.team_id = first_team and j.kind = 'correction' and r.note = 'Check UTR') = 1, 'correction job and note';
  assert public.replace_registration_proof(captain_token, 'TEST-UTR-2', now(), 'Bank',
    first_team || '/corrected.webp', expected) = 'pending', 'proof resubmission';
  assert public.review_payment(first_team, initial_proof, organizer, 'approved', null) = 'stale_proof', 'stale review';
  select id into corrected_proof from public.payment_proofs where object_path = first_team || '/corrected.webp';
  assert public.review_payment(first_team, corrected_proof, organizer, 'needs_correction', 'Check date') = 'needs_correction', 'second correction';
  assert (select count(*) from public.email_jobs where team_id = first_team and kind = 'correction') = 2, 'each correction has a job';
  assert public.replace_registration_proof(captain_token, 'TEST-UTR-3', now(), 'Bank',
    first_team || '/final.jpeg', expected) = 'pending', 'second proof resubmission';
  select id into corrected_proof from public.payment_proofs where object_path = first_team || '/final.jpeg';
  assert public.review_payment(first_team, corrected_proof, organizer, 'approved', null) = 'approved', 'approve corrected proof';
  assert (select count(*) from public.email_jobs where team_id = first_team and kind = 'approved') = 1, 'approval email';

  details:=jsonb_set(details,'{name}','"Second staging team"');
  assert public.submit_registration(next_team, repeat('2', 64), next_token, details, rules, 'TEST-UTR-3',
    now(), 'Bank', next_team || '/first.png', expected) = 'received', 'second registration';
  assert public.submit_registration(extra_team, repeat('3', 64), gen_random_uuid(), details, rules, 'TEST-UTR-4',
    now(), 'Bank', extra_team || '/first.png', expected) = 'capacity_reached', 'capacity';
  select id into next_proof from public.payment_proofs where team_id = next_team;
  assert public.review_payment(next_team, next_proof, organizer, 'approved', null) = 'duplicate_reference', 'reused approved UTR';

  select id into other_member from public.participants where team_id = next_team and position = 1;
  assert public.check_in_participants(first_team, organizer, array[first_member, other_member]) = 'invalid_participants', 'foreign participant';
  assert not exists (select 1 from public.attendance where participant_id = first_member), 'no partial writes';
  assert public.check_in_participants(first_team, organizer, array[first_member, first_member]) = 'checked_in', 'partial attendance';
  assert public.check_in_participants(first_team, organizer, array[first_member]) = 'already_checked_in', 'repeat check-in';
  assert public.check_in_participants(first_team, organizer, array[first_member, second_member]) = 'checked_in', 'later arrival';
  assert (select count(*) from public.attendance where participant_id in (first_member, second_member)) = 2, 'individual attendance';
  select public.event_overview() into counts;
  assert (counts->>'present')::integer >= 2 and (counts->>'corrections')::integer >= 0, 'organizer totals';
  assert not has_function_privilege('anon', 'public.event_overview()', 'execute'), 'anonymous overview access';
  assert not has_function_privilege('authenticated', 'public.check_in_participants(uuid,uuid,uuid[])', 'execute'), 'direct attendance access';
  assert has_function_privilege('service_role', 'public.check_in_participants(uuid,uuid,uuid[])', 'execute'), 'server attendance access';
end;
$$;

rollback;
