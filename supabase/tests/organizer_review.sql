-- Scoring, re-verification, and ranked publication. Fixtures roll back.
begin;

do $$
<<organizer_review>>
declare
  admin_id uuid := gen_random_uuid();
  second_admin uuid := gen_random_uuid();
  judge_id uuid := gen_random_uuid();
  team_ids uuid[] := '{}';
  submission_ids uuid[] := '{}';
  team_id uuid;
  submission_id uuid;
  old_revision uuid;
  counts jsonb;
  rubric jsonb := '[{"name":"Innovation","weight":60},{"name":"Presentation","weight":40}]';
  scores jsonb := '{"Innovation":8,"Presentation":8}';
  higher jsonb := '{"Innovation":9,"Presentation":9}';
  roster jsonb := '{"name":"Review test","track":"Artificial Intelligence and Productivity","consentVersion":"test","members":[
    {"name":"Captain","college":"SRM","email":"captain@example.com","phone":"1234567890","academicYear":"2"},
    {"name":"Two","college":"SRM","email":"two@example.com","phone":"1234567891","academicYear":"2"},
    {"name":"Three","college":"SRM","email":"three@example.com","phone":"1234567892","academicYear":"2"},
    {"name":"Four","college":"SRM","email":"four@example.com","phone":"1234567893","academicYear":"2"}]}';
  project jsonb := '{"title":"Round 1 project","repoUrl":"https://github.com/andropedia/test"}';
  ranking uuid[];
begin
  insert into auth.users (id,email) values (admin_id,admin_id||'@example.com'),
    (second_admin,second_admin||'@example.com'),(judge_id,judge_id||'@example.com');
  insert into public.staff values (admin_id,'admin'),(second_admin,'admin'),(judge_id,'judge');
  update public.round_settings set registration_opens_at=now()-interval '2 hours',
    problems_open_at=now()-interval '1 hour',round_one_closes_at=now()+interval '1 hour',
    results_open_at=now()+interval '2 hours',primary_closes_at=now()+interval '4 hours',
    payment='{"feePaise":60000,"basis":"team","upiId":"club@example","payee":"Club","refund":"Test"}' where singleton;

  assert public.configure_organizer_rubric(judge_id,rubric)='access_denied','judge cannot change organizer rubric';
  assert public.configure_organizer_rubric(admin_id,'[{"name":"Innovation","weight":99}]')='invalid_rubric','weights total 100';
  assert public.configure_organizer_rubric(admin_id,rubric)='saved','approved organizer rubric';
  for i in 1..61 loop
    team_id:=gen_random_uuid();
    roster:=jsonb_set(roster,'{name}',to_jsonb('Review team ' || i));
    assert public.register_round_one(team_id,gen_random_uuid(),team_id::text,roster,project)='received','seed eligible submission';
    select id into submission_id from public.project_submissions p where p.team_id=organizer_review.team_id;
    team_ids:=array_append(team_ids,team_id);
    submission_ids:=array_append(submission_ids,submission_id);
  end loop;

  old_revision:=submission_ids[1];
  assert public.save_project_submission(team_ids[1],'round_one',gen_random_uuid(),project)->>'result'='saved','submit latest evidence';
  select id into submission_id from public.project_submissions p where p.team_id=team_ids[1] and version=2;
  submission_ids[1]:=submission_id;
  assert public.publish_scored_round_results(team_ids[1:60],admin_id)='outside_results_window','participant release stays scheduled';
  assert public.record_organizer_review(admin_id,team_ids[1],old_revision,1,scores,'')='submission_updated','score follows latest revision';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],2,scores,'')='review_order_changed','cannot skip the first score';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],1,'{"Innovation":8.5,"Presentation":8}','')='invalid_scores','integer score bounds';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],1,'{"Innovation":10}','')='invalid_scores','every criterion scored';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],1,scores,'Initial scoring')='saved','staff can score while submissions are open';

  update public.round_settings set round_one_closes_at=now()-interval '30 minutes',results_open_at=now()-interval '5 minutes' where singleton;
  assert public.publish_scored_round_results(team_ids[1:60],admin_id)='reviews_incomplete','publication requires every review';
  assert public.record_organizer_review(judge_id,team_ids[1],submission_ids[1],1,scores,'')='access_denied','organizer-only scoring';
  assert public.configure_organizer_rubric(admin_id,rubric)='rubric_frozen','shared rubric freezes when scoring begins';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],1,scores,'')='review_order_changed','retry does not duplicate a pass';
  assert public.record_organizer_review(second_admin,team_ids[1],submission_ids[1],2,higher,'Rechecked with evidence')='saved','first re-verification';
  assert (public.organizer_review_counts()->>'second')::int=1,'second re-verification queue';
  assert public.publish_scored_round_results(team_ids[1:60],admin_id)='reviews_incomplete','one re-verification is insufficient';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],3,scores,'Final check')='saved','second re-verification';
  assert (select final_score=80 from public.round_one_review_queue q where q.team_id=team_ids[1]),'final score uses the last verified pass';
  assert (select count(*)=3 from public.round_one_reviews r where r.submission_id=submission_ids[1]),'all three passes kept';
  assert (select reviewer=second_admin from public.round_one_reviews r where r.submission_id=submission_ids[1] and pass=2),'reviewer audit';

  for i in 2..61 loop
    for stage in 1..3 loop
      assert public.record_organizer_review(admin_id,team_ids[i],submission_ids[i],stage,
        case when i=61 then higher else scores end,'')='saved','complete all three review passes';
    end loop;
  end loop;
  counts:=public.organizer_review_counts();
  assert (counts->>'total')::int=61 and (counts->>'verified')::int=61,'queue totals';
  assert public.publish_scored_round_results(team_ids[1:60],admin_id)='higher_scoring_team_missing','cannot omit a better team';
  ranking:=array_append(team_ids[1:59],team_ids[61]);
  assert public.publish_scored_round_results(ranking,admin_id)='ranking_must_follow_scores','score order required';
  ranking:=array_prepend(team_ids[61],team_ids[1:59]);
  assert public.publish_scored_round_results(ranking,admin_id)='published','publish verified score order with approved tie handling';
  assert (select result_rank=1 and result_status='selected' from public.teams where id=team_ids[61]),'highest score selected first';
  assert (select count(*)=50 from public.teams where result_status='selected'),'50 selected teams';
  assert (select count(*)=10 from public.teams where result_status='waitlisted'),'10 ranked backups';
  assert (select result_status='not_selected' from public.teams where id=team_ids[60]),'remaining team status';
  assert (select count(*)=60 from public.email_jobs where kind in ('round_selected','round_waitlisted')),'result emails queued once';
  assert (select count(*)=1 from public.email_jobs e where e.kind='round_not_selected' and e.team_id=team_ids[60]),'unselected team gets a result email';
  assert public.publish_scored_round_results(ranking,admin_id)='already_published','result emails are not queued again';
  assert public.record_organizer_review(admin_id,team_ids[1],submission_ids[1],3,scores,'')='results_published','published scores locked';
  assert not has_table_privilege('authenticated','public.round_one_reviews','select'),'reviews are private';
  assert not has_function_privilege('anon','public.publish_scored_round_results(uuid[],uuid)','execute'),'public publication blocked';
end;
$$;

rollback;
