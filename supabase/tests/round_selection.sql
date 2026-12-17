-- Transactional regression assertions for the scheduled AndroForge workflow.
begin;

do $$
declare
  admin_id uuid := gen_random_uuid();
  judge_id uuid := gen_random_uuid();
  other_judge uuid := gen_random_uuid();
  ids uuid[] := array[]::uuid[];
  team uuid;
  attempt uuid;
  proof uuid;
  member uuid;
  project jsonb := '{"title":"Example","repoUrl":"https://github.com/androforge/test"}';
  payload jsonb := '{
    "name":"Example","track":"Artificial Intelligence and Productivity","consentVersion":"test","members":[
      {"name":"Captain","college":"SRM University","email":"captain@example.com","phone":"1234567890","academicYear":"2"},
      {"name":"Member 2","college":"srm  university","email":"two@example.com","phone":"1234567891","academicYear":"2"},
      {"name":"Member 3","college":"SRM University","email":"three@example.com","phone":"1234567892","academicYear":"2"},
      {"name":"Member 4","college":"SRM University","email":"four@example.com","phone":"1234567893","academicYear":"2"}
    ]
  }';
  terms jsonb := '{"feePaise":15000,"basis":"member","platformFeePaise":2000,"upiId":"club@example","payee":"Club","refund":"Non-refundable"}';
  result jsonb;
  judge_project uuid;
  test_pass_hash text := repeat('a',64);
begin
  insert into auth.users (id,email) values(admin_id,admin_id||'@example.com'),(judge_id,judge_id||'@example.com'),(other_judge,other_judge||'@example.com');
  insert into public.staff values(admin_id,'admin'),(judge_id,'judge'),(other_judge,'judge');
  assert (select registration_opens_at='2026-12-20 00:00+05:30'::timestamptz and problems_open_at='2026-12-23 00:00+05:30'::timestamptz
    and round_one_closes_at='2027-01-10 00:00+05:30'::timestamptz and results_open_at='2027-01-12 00:00+05:30'::timestamptz
    and primary_closes_at='2027-01-15 00:00+05:30'::timestamptz and backup_closes_at='2027-01-17 00:00+05:30'::timestamptz
    from public.round_settings where singleton),'configured IST calendar';

  update public.round_settings set registration_opens_at=now()-interval '2 hours',problems_open_at=now()+interval '1 hour',
    round_one_closes_at=now()+interval '2 hours',results_open_at=now()+interval '3 hours',
    primary_closes_at=now()+interval '5 hours',backup_closes_at=now()+interval '7 hours',
    final_email_at=now()+interval '9 hours',entry_opens_at=now()+interval '1 day',entry_closes_at=now()+interval '2 days',
    payment=terms where singleton;
  team:=gen_random_uuid();
  attempt:=gen_random_uuid();
  assert public.register_round_one(team,attempt,repeat('b',64),payload,project)='submissions_not_open','problem statement release';
  assert public.register_round_one(team,attempt,repeat('b',64),jsonb_set(payload,'{members,3,college}','"Different College"'),null)
    ='invalid_roster','same-university rule at database boundary';
  assert public.register_round_one(team,attempt,repeat('b',64),payload,null)='received','free registration before problem release';
  assert public.register_round_one(team,attempt,repeat('b',64),payload,null)='received','idempotent free registration';
  begin
    perform public.register_round_one(gen_random_uuid(),gen_random_uuid(),repeat('f',64),
      jsonb_set(payload,'{name}','"  eXamPle  "'),null);
    raise exception 'Duplicate name was accepted';
  exception when unique_violation then
    assert sqlerrm like '%teams_name_key_unique%','duplicate team name constraint';
  end;
  assert (select count(*)=4 from public.participants where team_id=team),'four team members';
  assert (select payment_status='not_due' and expected_amount_paise is null and pass_hash is null from public.teams where id=team),
    'no Round 1 fee or QR';
  assert (select count(*)=1 from public.email_jobs where team_id=team and kind='round_registered'),'one Round 1 acknowledgement';
  assert public.reset_team_access(team,admin_id,1,repeat('d',64))='reset','organizer resets private access';
  assert public.reset_team_access(team,admin_id,1,repeat('e',64))='team_access_changed','stale reset cannot replace a new credential';
  assert (select access_version=2 and pass_hash is null from public.teams where id=team),'reset rotates the session version and preserves pass state';
  assert public.submit_invited_payment(team,test_pass_hash,'STAGE-REF',now(),null,'not-paid.png',60000)='payment_closed','uninvited team cannot pay';
  assert public.claim_round_login('rate-test'),'first sign-in attempt';
  for i in 2..12 loop assert public.claim_round_login('rate-test'),'allowed attempts'; end loop;
  assert not public.claim_round_login('rate-test'),'rate limit enforced';

  update public.round_settings set problems_open_at=now()-interval '1 hour' where singleton;
  attempt:=gen_random_uuid();
  result:=public.save_project_submission(team,'round_one',attempt,project);
  assert result->>'result'='saved' and result->'submission'->>'version'='1','first revision';
  result:=public.save_project_submission(team,'round_one',attempt,project);
  assert result->'submission'->>'version'='1','safe submission retry';
  ids:=array_append(ids,team);
  for i in 2..61 loop
    payload:=jsonb_set(payload,'{name}',to_jsonb('Test team ' || i));
    team:=gen_random_uuid();
    assert public.register_round_one(team,gen_random_uuid(),team::text,payload,project)='received','Round 1 accepts more than 60 teams';
    assert (select count(*)=1 from public.email_jobs j join public.project_submissions p on p.id=j.submission_id
      where j.team_id=team and j.kind='submission_received' and p.stage='round_one' and p.version=1),
      'a submission attached to registration gets a confirmation for revision one';
    ids:=array_append(ids,team);
  end loop;
  assert public.publish_judged_round_results(ids[1:60],admin_id)='outside_results_window','early results blocked';

  update public.round_settings set round_one_closes_at=now()-interval '15 minutes',results_open_at=now()-interval '5 minutes' where singleton;
  assert public.save_project_submission(ids[1],'round_one',gen_random_uuid(),project)->>'result'='submissions_closed','late edits blocked';
  assert public.publish_judged_round_results(ids[1:59],admin_id)='provide_ranked_submissions','complete top-50 and backup list';
  assert public.publish_judged_round_results(ids[1:60],admin_id)='published','results published';
  assert public.publish_judged_round_results(ids[1:60],admin_id)='already_published','result publication idempotence';
  assert (select count(*)=50 from public.teams where payment_wave='primary'),'50 initial payment offers';
  assert (select count(*)=10 from public.teams where result_status='waitlisted'),'10 backups';
  assert (select result_status='not_selected' and payment_wave is null from public.teams where id=ids[61]),'unselected teams see status but no offer';
  assert (select count(*)=60 from public.email_jobs where kind in ('round_selected','round_waitlisted')),'selected and waitlist notifications';
  assert public.submit_invited_payment(ids[1],test_pass_hash,'STAGE-REF',now(),'Test Bank','round-test.png',62000)='invitation_not_sent',
    'payment is gated by successful invitation email';
  update public.email_jobs set sent_at=now() where team_id=any(ids[1:2]) and kind='round_selected';
  assert public.submit_invited_payment(ids[1],test_pass_hash,'STAGE-REF',now(),'Test Bank','round-test.png',60000)='incorrect_amount','team fee includes platform fee';
  assert public.submit_invited_payment(ids[1],test_pass_hash,'STAGE-REF',now(),null,'round-test.png',62000)='sender_bank_required','sender bank required';
  assert public.submit_invited_payment(ids[1],test_pass_hash,'STAGE-REF',now(),'Test Bank','round-test.png',62000)='pending','invited payment';
  assert public.submit_invited_payment(ids[2],repeat('c',64),' stage-ref ',now(),'Test Bank','round-test2.png',62000)='duplicate_reference',
    'same UTR is blocked for another team before approval';
  assert (select count(*)=1 from public.email_jobs where team_id=ids[1] and kind='received'),'receipt acknowledgement queued';
  assert (select pass_hash is not null and payment_status='pending' from public.teams where id=ids[1]),'issued QR is pending';
  select id into proof from public.payment_proofs where team_id=ids[1];
  assert public.review_bank_payment(ids[1],proof,admin_id,'approved',null,61999,'STAGE-REF',now(),false)='incorrect_bank_amount','finance cannot approve a mismatched credit';
  assert public.review_bank_payment(ids[1],proof,admin_id,'approved',null,null,null,null,false)='incorrect_bank_amount','bank amount required for approval';
  assert public.review_bank_payment(ids[1],proof,admin_id,'approved',null,62000,'STAGE-INVALID',now(),false)='incorrect_bank_reference','bank UTR must match';
  assert public.review_bank_payment(ids[1],proof,admin_id,'approved',null,62000,'STAGE-REF',now()-interval '1 day',false)='bank_credit_outside_window','bank credit must be within the invitation window';
  assert public.review_bank_payment(ids[1],proof,admin_id,'approved',null,62000,'STAGE-REF',now(),false)='approved','seat confirmed by finance';
  assert (select bank_amount_paise=62000 and bank_credited_at=now() from public.payment_reviews where proof_id=proof),'actual bank amount and credit time recorded';
  assert (select count(*)=1 from public.email_jobs where team_id=ids[1] and kind='approved'),'entry QR email queued after approval';
  assert public.submit_invited_payment(ids[2],repeat('c',64),'STAGE-REF2',now(),'Test Bank','round-test2.png',62000)='pending','timely proof holds seat';
  update public.email_jobs set sent_at=now() where team_id=any(ids[49:50]) and kind='round_selected';
  assert public.submit_invited_payment(ids[49],repeat('f',64),'STAGE-DISPUTED',now(),'Test Bank','disputed.png',62000)='pending','unverified UTR claimed';
  select id into proof from public.payment_proofs where team_id=ids[49];
  assert public.review_bank_payment(ids[49],proof,admin_id,'needs_correction','UTR belongs to another team',null,null,null,true)='needs_correction',
    'finance can release a disputed claim with an audit entry';
  assert (select released_utr from public.payment_reviews where proof_id=proof),'reassignment is audited';
  assert public.submit_invited_payment(ids[49],repeat('f',64),'stage-disputed',now(),'Test Bank','disputed2.png',62000)='released_reference',
    'the rejected team cannot take the same UTR again';
  assert public.submit_invited_payment(ids[50],repeat('e',64),'stage-disputed',now(),'Test Bank','reassigned.png',62000)='pending',
    'another team can submit the released reference';
  update public.teams set payment_status='approved' where id=any(ids[4:50]);

  assert (public.advance_round_selection()->>'promoted')::int=0,'no early waitlist release';
  update public.round_settings set primary_closes_at=now()-interval '1 minute' where singleton;
  update public.teams set payment_deadline=now()-interval '1 minute' where payment_wave='primary';
  assert (public.advance_round_selection()->>'promoted')::int=1,'release only confirmed vacancy';
  assert (select payment_wave='backup' from public.teams where id=ids[51]),'first-ranked backup receives offer';
  assert (select payment_wave is null from public.teams where id=ids[52]),'second backup waits';
  select id into proof from public.payment_proofs where team_id=ids[2];
  assert public.review_bank_payment(ids[2],proof,admin_id,'needs_correction','Check the UTR',null,null,null,false)='needs_correction','finance rejects a late-reviewed proof';
  assert (public.advance_round_selection()->>'promoted')::int=1,'next backup receives newly freed seat';
  assert (select payment_wave='backup' from public.teams where id=ids[52]),'next-ranked backup';
  assert public.submit_invited_payment(ids[2],repeat('c',64),'STAGE-REF2',now(),'Test Bank','round-late.png',62000)='payment_closed','primary deadline is enforced';
  assert (public.advance_round_selection()->>'promoted')::int=0,'repeat scheduler is safe';

  update public.round_settings set final_email_at=now()-interval '1 minute',final_opens_at=now()-interval '1 hour',
    final_closes_at=now()+interval '1 hour' where singleton;
  assert (public.advance_round_selection()->>'confirmed')::int=48,'final confirmations only for paid teams';
  assert (public.advance_round_selection()->>'confirmed')::int=0,'one final email per paid team';
  select id into member from public.participants where team_id=ids[1] and position=1;
  assert public.check_in_event_participants(ids[1],admin_id,array[member])='entry_closed','event dates gate attendance';
  update public.round_settings set entry_opens_at=now()-interval '1 hour',entry_closes_at=now()+interval '1 hour' where singleton;
  assert public.check_in_event_participants(ids[1],admin_id,array[member])='checked_in','entry opens for paid team';
  assert public.check_in_event_participants(ids[1],admin_id,array[member])='already_checked_in','repeat entry check-in';
  assert public.save_project_submission(ids[2],'final',gen_random_uuid(),project)->>'result'='submissions_closed','unverified team cannot submit final project';
  assert public.save_project_submission(ids[1],'final',gen_random_uuid(),project)->>'result'='saved','paid team final submission';

  assert public.configure_judging(admin_id,'final','[{"name":"Innovation","weight":60},{"name":"Presentation","weight":40}]',
    now()+interval '1 day',now()+interval '2 days')='saved','judging rubric configuration';
  assert public.assign_judge(admin_id,judge_id,ids[1],'final')='assigned','assign judge to paid team';
  assert public.configure_judging(admin_id,'final','[]',now(),now()+interval '1 hour')='rubric_frozen','rubric freezes at assignment';
  select id into judge_project from public.project_submissions where team_id=ids[1] and stage='final';
  assert public.record_evaluation(other_judge,ids[1],'final',judge_project,'{"Innovation":8,"Presentation":9}',null,true)='not_assigned',
    'unassigned judge blocked';
  assert public.record_evaluation(judge_id,ids[1],'final',judge_project,'{"Innovation":8,"Presentation":11}',null,true)='invalid_scores','range validation';
  assert public.record_evaluation(judge_id,ids[1],'final',judge_project,'{"Innovation":8}',null,true)='complete_all_scores','all final scores required';
  assert public.record_evaluation(judge_id,ids[1],'final',judge_project,'{"Innovation":8}',null,false)='saved','partial draft before legacy judging window';
  assert public.record_evaluation(judge_id,ids[1],'final',judge_project,'{"Innovation":8,"Presentation":9}',null,true)='finalized','judge submits once';
  assert public.record_evaluation(judge_id,ids[1],'final',judge_project,'{"Innovation":10,"Presentation":10}',null,true)='already_finalized','duplicate final blocked';
  assert (select average=84 and finalized=1 from public.judging_overview('final') where team_id=ids[1]),'weighted score';
  assert public.reopen_evaluation(admin_id,judge_id,ids[1],'final','Correct a data entry error')='reopened','authorized score correction';
  assert (select count(*)=1 from public.judging_audit where team_id=ids[1] and action='score_reopened'),'score correction audit';
  assert not has_function_privilege('authenticated','public.record_evaluation(uuid,uuid,text,uuid,jsonb,text,boolean)','execute'),'scoring RPC stays server-only';
end;
$$;

rollback;
