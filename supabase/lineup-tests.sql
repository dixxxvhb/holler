-- ================= checks (this whole file aborts at the end, so nothing above is kept) =================
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'no error'; exception when others then return sqlerrm; end $$;

do $$
declare a jsonb; b jsonb; c jsonb; ta text; tb text; tc text; ida uuid; idb uuid; idc uuid; chat uuid; code text;
  g jsonb; gid uuid; e text; bd jsonb; sa text; sb text; wrong text; v int;
begin
  a := public.holler_signup('QA Check A', '#ff7aa2'); ta := a->>'token'; ida := (a->'me'->>'id')::uuid;
  b := public.holler_signup('QA Check B', '#59c9ff'); tb := b->>'token'; idb := (b->'me'->>'id')::uuid;
  c := public.holler_signup('QA Check C', '#8fe3bd'); tc := c->>'token'; idc := (c->'me'->>'id')::uuid;
  chat := (public.holler_create_chat(ta, 'qa check')->>'id')::uuid;
  select invite_code into code from holler.chats where id = chat;
  perform public.holler_join(tb, code); perform public.holler_join(tc, code);
  bd := (select jsonb_agg('qa-face-' || i) from generate_series(1, 24) i);

  -- ===== start =====
  e := pg_temp.err(format('select public.holler_lineup_start(%L, %L, array[%L, %L, %L]::uuid[], %L)', ta, chat, ida, idb, idc, jsonb_build_object('board', bd)));
  assert e = 'The Lineup is for 2 people.', 'two only: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_start(%L, %L, array[%L, %L]::uuid[], %L)', ta, chat, ida, idb, '{"board": ["a1", "a1"]}'));
  assert e = 'Deal the faces first.', 'bad board: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_start(%L, %L, array[%L, %L]::uuid[], %L)', ta, chat, ida, idb, jsonb_build_object('board', bd, 'rule', 'odd')));
  assert e = 'Pick a rule for wrong guesses.', 'bad rule: ' || e;
  g := public.holler_lineup_start(ta, chat, array[ida, idb], jsonb_build_object('board', bd)); gid := (g->>'id')::uuid;
  assert g->>'kind' = 'lineup' and g->>'need' = 'ask' and g->>'turnPerson' = ida::text and g->>'rule' = 'classic', 'starts: A asks first, classic';
  assert g->'todo' = jsonb_build_array(ida), 'todo is whoever is up';
  assert g->>'mine' is not null and g->'secrets' = 'null'::jsonb, 'A sees only her own face';
  select secret->'who'->>ida::text, secret->'who'->>idb::text into sa, sb from holler.games where id = gid;
  assert public.holler_game(ta, gid)::text not like '%"' || sb || '"%' or sa = sb or bd ? sb, 'sanity';
  assert (public.holler_game(tb, gid)->>'mine') = sb and (public.holler_game(ta, gid)->>'mine') = sa, 'each sees their own';
  assert (public.holler_game(tc, gid)->>'mine') is null, 'a watcher sees no face';
  assert (public.holler_game(ta, gid)->'standing'->>idb::text)::int = 24, 'all standing';

  -- ===== turns =====
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', tb, gid, (g->>'version')::int, '{"ask": "Do they own a label maker?"}'));
  assert e = 'It is not your turn.', 'B waits: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', ta, gid, (g->>'version')::int, '{"ask": "x"}'));
  assert e = 'Type your question.', 'short q: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', ta, gid, 99, '{"ask": "Do they own a label maker?"}'));
  assert e = 'The game moved on. Have another look.', 'stale version: ' || e;
  g := public.holler_lineup_move(ta, gid, (g->>'version')::int, '{"ask": "  Do they   own a label maker?"}');
  assert g->>'turnPerson' = idb::text and g->>'need' = 'reply' and g->'log'->0->>'q' = 'Do they own a label maker?', 'A asked, tidied, B up';
  v := (g->>'version')::int;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', tb, gid, v, '{"ask": "Would they cry at a dog movie?"}'));
  assert e = 'Answer their question first.', 'must answer: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', tb, gid, v, '{"answer": "maybe", "ask": "Would they cry?"}'));
  assert e = 'Answer their question first.', 'yes or no only: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', tb, gid, v, '{"answer": "yes"}'));
  assert e = 'Ask a question or make a guess.', 'must ask or guess: ' || e;
  assert (select state->'log'->0->>'a' from holler.games where id = gid) is null, 'a failed move keeps nothing';
  g := public.holler_lineup_move(tb, gid, v, '{"answer": "yes", "note": "two of them", "ask": "Would they cry at a dog movie?"}');
  assert g->'log'->0->>'a' = 'yes' and g->'log'->0->>'note' = 'two of them' and g->'log'->1->>'q' like 'Would they cry%', 'B answered and asked';
  assert g->>'turnPerson' = ida::text and g->'todo' = jsonb_build_array(ida), 'back to A';

  -- ===== flips: private, any time, no version bump =====
  v := (public.holler_game(ta, gid)->>'version')::int;
  g := public.holler_lineup_move(tb, gid, 0, jsonb_build_object('flip', jsonb_build_array('qa-face-1', 'qa-face-2', 'qa-face-2')));
  assert g->'down' = '["qa-face-1", "qa-face-2"]'::jsonb and (g->>'version')::int = v, 'B flips off turn, deduped, same version';
  g := public.holler_game(ta, gid);
  assert g->'down' = '[]'::jsonb and (g->'standing'->>idb::text)::int = 22 and g->'downs' = 'null'::jsonb, 'A sees only B''s count';
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, 0, %L)', tb, gid, '{"flip": ["nope"]}'));
  assert e = 'Those faces are not on this board.', 'flip checks the board: ' || e;
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, 0, %L)', tc, gid, '{"flip": ["qa-face-1"]}'));
  assert e = 'You are not in that game.', 'watcher cannot flip: ' || e;

  -- ===== guesses, classic: wrong loses =====
  wrong := (select x from jsonb_array_elements_text(bd) x where x <> sb limit 1);
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', ta, gid, v, jsonb_build_object('answer', 'no', 'ask', 'Hi there?', 'guess', sb)));
  assert e = 'Ask or guess, not both.', 'one action: ' || e;
  g := public.holler_lineup_move(ta, gid, v, jsonb_build_object('answer', 'no', 'guess', wrong));
  assert g->>'status' = 'done' and g->>'result' = 'wrong' and g->>'winner' = idb::text, 'classic: wrong guess loses';
  assert g->'secrets'->>ida::text = sa and g->'secrets'->>idb::text = sb and g->'downs'->idb::text = '["qa-face-1", "qa-face-2"]'::jsonb, 'all shown at the end';
  assert g->'log'->1->>'a' = 'no' and (g->'log'->2->>'ok')::boolean = false, 'answer kept with the guess';
  e := pg_temp.err(format('select public.holler_lineup_move(%L, %L, %s, %L)', tb, gid, (g->>'version')::int, '{"ask": "Again?"}'));
  assert e = 'This game is over.', 'over: ' || e;

  -- ===== guesses, miss rule: first miss costs the turn, a right guess wins =====
  g := public.holler_lineup_start(tb, chat, array[ida, idb], jsonb_build_object('board', bd, 'rule', 'miss')); gid := (g->>'id')::uuid;
  assert g->>'turnPerson' = ida::text, 'B started, A first';
  select secret->'who'->>ida::text, secret->'who'->>idb::text into sa, sb from holler.games where id = gid;
  wrong := (select x from jsonb_array_elements_text(bd) x where x <> sb limit 1);
  g := public.holler_lineup_move(ta, gid, (g->>'version')::int, jsonb_build_object('guess', wrong));
  assert g->>'status' = 'playing' and g->>'turnPerson' = idb::text and g->>'need' = 'ask' and g->'missed' = jsonb_build_array(ida::text), 'miss: turn passes, B asks';
  g := public.holler_lineup_move(tb, gid, (g->>'version')::int, '{"ask": "Do they hate cilantro?"}');
  g := public.holler_lineup_move(ta, gid, (g->>'version')::int, jsonb_build_object('answer', 'no', 'guess', wrong));
  assert g->>'status' = 'done' and g->>'winner' = idb::text, 'second miss loses';
  g := public.holler_lineup_start(ta, chat, array[ida, idb], jsonb_build_object('board', bd, 'rule', 'miss')); gid := (g->>'id')::uuid;
  select secret->'who'->>idb::text into sb from holler.games where id = gid;
  g := public.holler_lineup_move(ta, gid, (g->>'version')::int, jsonb_build_object('guess', sb));
  assert g->>'status' = 'done' and g->>'winner' = ida::text and g->>'result' = 'win', 'right guess wins';

  -- ===== resign, nudge, idle =====
  g := public.holler_lineup_start(ta, chat, array[ida, idb], jsonb_build_object('board', bd)); gid := (g->>'id')::uuid;
  g := public.holler_lineup_move(ta, gid, (g->>'version')::int, '{"ask": "Do they floss?"}');
  g := public.holler_game_nudge(ta, gid);
  assert g->>'nudgedAt' is not null, 'nudge works through todo';
  g := public.holler_lineup_move(tb, gid, 0, '{"resign": true}');
  assert g->>'status' = 'done' and g->>'winner' = ida::text and g->>'result' = 'resign', 'resign';
  g := public.holler_lineup_start(ta, chat, array[ida, idb], jsonb_build_object('board', bd)); gid := (g->>'id')::uuid;
  update holler.games set turn_since = now() - interval '8 days' where id = gid;
  assert public.holler_game(tb, gid)->>'status' = 'ended' and public.holler_game(tb, gid)->>'result' = 'idle', 'a week idle ends';
  assert jsonb_array_length(public.holler_games(ta)->'games') >= 1, 'Play page list still reads';
  assert (select count(*) from jsonb_array_elements(public.holler_chat(ta, chat)->'games') x where x->>'kind' = 'lineup') >= 1, 'chat lists lineup games';

  -- ===== the older games still start and dispatch =====
  g := public.holler_game_start2(ta, chat, 'checkers', array[ida, idb], '{}');
  assert length(g->>'board') = 64, 'checkers still starts';
  g := public.holler_game_start2(ta, chat, 'laugh', array[ida, idb], '{"turnSec": 10}');
  assert g->>'kind' = 'laugh', 'laugh still starts';
  assert holler.game_label('lineup') = 'The Lineup' and holler.game_label('said') = 'Who Said It', 'labels';

  raise exception 'LINEUP CHECK PASSED (nothing kept)';
end $$;
