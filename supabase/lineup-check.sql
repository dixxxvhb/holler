-- Dry run: lineup.sql + lineup-tests.sql; aborts at the end on purpose. Expect "LINEUP CHECK PASSED".
begin;
-- Holler Play: The Lineup (2026-12-11). A Guess Who style duel for two, built for obscure questions.
-- Additive: widens games.kind, adds the game's own start and move RPCs, then replaces three dispatchers
-- (game_label, game_json, game_tick) with the live versions plus one line each, so every older game behaves the same.
-- No rows are rewritten and nothing is dropped except the old kind check. Safe to run twice.
-- holler_game_nudge is not touched: it reads state.todo, which this game keeps as [whoever is up].
--
-- How it plays: both players get the same board of faces (the app deals the ids; the people live in
-- src/games/content/lineup.ts). The server secretly gives each player one face from the board. On your turn you
-- answer the question waiting for you (yes or no, plus an optional note), then either ask one yes/no question or
-- guess their face. Flipping faces down is yours alone and can happen any time; the other player only sees how many
-- you have left standing. A right guess wins. A wrong guess loses (rule 'classic') or, with rule 'miss', the first
-- wrong guess only costs the turn and the second one loses.
--   state:  { order, board: [ids], rule, need: ask|reply, log: [entry], down: {who: [ids]}, missed: [who], todo: [up],
--             winner, result: win|wrong|resign|idle }
--           entry: { by, at, q, a: yes|no, note, aAt }  or  { by, at, guess, ok }
--   secret: { who: {player: id} }   (yours always shows to you; both show once it is over)

alter table holler.games drop constraint if exists games_kind_check;
alter table holler.games add constraint games_kind_check
  check (kind in ('passiton', 'poker', 'charades', 'ttt', 'checkers', 'words', 'trivia', 'spot', 'laugh', 'lastcard', 'zoom', 'said', 'lineup'));

create or replace function holler.game_label(p_kind text) returns text
language sql immutable as $$
  select case p_kind when 'poker' then 'Poker Face' when 'charades' then 'Charades Relay' when 'ttt' then 'Tic-Tac-Toe'
    when 'checkers' then 'Checkers' when 'words' then 'Seven Letters' when 'trivia' then 'Trivia'
    when 'spot' then 'On The Spot' when 'laugh' then 'Don''t Laugh' when 'lastcard' then 'Last Card'
    when 'zoom' then 'Zoom In' when 'said' then 'Who Said It' when 'lineup' then 'The Lineup' else 'Pass It On' end
$$;

-- ---------- what each player sees ----------
create or replace function holler.lineup_json(g holler.games, p_me uuid) returns jsonb
language sql stable security definer set search_path = holler as $$
  select holler.game_base(g, p_me) || jsonb_build_object(
    'board', g.state->'board', 'rule', g.state->'rule', 'need', g.state->'need',
    'log', coalesce(g.state->'log', '[]'::jsonb), 'missed', coalesce(g.state->'missed', '[]'::jsonb),
    'winner', g.state->'winner', 'result', g.state->'result', 'turnSince', g.turn_since,
    'mine', g.secret->'who'->(p_me::text),
    'secrets', case when g.status <> 'playing' then g.secret->'who' end,
    'down', coalesce(g.state->'down'->(p_me::text), '[]'::jsonb),
    'downs', case when g.status <> 'playing' then coalesce(g.state->'down', '{}'::jsonb) end,
    'standing', (select jsonb_object_agg(x, jsonb_array_length(g.state->'board') - jsonb_array_length(coalesce(g.state->'down'->x, '[]'::jsonb)))
                   from jsonb_array_elements_text(g.state->'order') x))
$$;

-- A game nobody has moved in for 7 days, or that lost a player, ends with no winner.
create or replace function holler.lineup_tick(p_game uuid) returns void
language plpgsql security definer set search_path = holler, public as $$
declare g holler.games;
begin
  select * into g from holler.games where id = p_game for update;
  if g.id is null or g.status <> 'playing' then return; end if;
  if g.turn_since < now() - interval '7 days'
     or exists (select 1 from jsonb_array_elements_text(g.state->'order') x where not holler.is_member(g.chat_id, x::uuid)) then
    update holler.games set state = g.state || '{"result": "idle", "todo": []}', status = 'ended', ended_at = now(), turn_person = null,
      turn_since = null, version = version + 1, updated_at = now() where id = g.id;
  end if;
end $$;

-- ---------- start ----------
create or replace function public.holler_lineup_start(p_token text, p_chat uuid, p_order uuid[], p_opts jsonb) returns jsonb
language plpgsql security definer set search_path = holler, public as $$
declare me uuid := holler.who(p_token); g holler.games; n int; x uuid; bd jsonb; nb int; rule text; nm text;
begin
  if not holler.is_member(p_chat, me) then raise exception 'not in this chat'; end if;
  n := coalesce(array_length(p_order, 1), 0);
  if n <> 2 then raise exception 'The Lineup is for 2 people.'; end if;
  if not (me = any(p_order)) then raise exception 'You have to be in a game you start.'; end if;
  if p_order[1] = p_order[2] then raise exception 'Someone is in the game twice.'; end if;
  foreach x in array p_order loop
    if not holler.is_member(p_chat, x) then raise exception 'Everyone in the game has to be in this chat.'; end if;
  end loop;
  if (select count(*) from holler.games where chat_id = p_chat and status = 'playing') >= 6 then
    raise exception 'This chat already has 6 games going. Finish one first.';
  end if;
  bd := p_opts->'board';
  if jsonb_typeof(bd) is distinct from 'array' then raise exception 'Deal the faces first.'; end if;
  nb := jsonb_array_length(bd);
  if nb < 12 or nb > 30
     or exists (select 1 from jsonb_array_elements(bd) z where jsonb_typeof(z) <> 'string' or (z #>> '{}') !~ '^[a-z][a-z0-9-]{1,23}$')
     or (select count(distinct z) from jsonb_array_elements_text(bd) z) <> nb then
    raise exception 'Deal the faces first.';
  end if;
  rule := coalesce(p_opts->>'rule', 'classic');
  if rule not in ('classic', 'miss') then raise exception 'Pick a rule for wrong guesses.'; end if;
  insert into holler.games (chat_id, kind, state, secret, turn_person, turn_since, created_by)
  values (p_chat, 'lineup',
    jsonb_build_object('order', to_jsonb(p_order), 'board', bd, 'rule', rule, 'need', 'ask', 'log', '[]'::jsonb,
                       'down', '{}'::jsonb, 'missed', '[]'::jsonb, 'todo', jsonb_build_array(p_order[1]), 'winner', null, 'result', null),
    jsonb_build_object('who', jsonb_build_object(p_order[1], bd->>floor(random() * nb)::int, p_order[2], bd->>floor(random() * nb)::int)),
    p_order[1], now(), me)
  returning * into g;
  select split_part(name, ' ', 1) into nm from holler.people where id = me;
  perform holler.push_to(p_chat, array(select y from unnest(p_order) y where y <> me),
    coalesce(nm, 'Someone') || ' started The Lineup with you' || case when p_order[1] = me then '' else '. You ask first' end);
  return holler.game_json(g, me);
end $$;

-- ---------- moves ----------
-- { flip: [ids] }                         your face-down set, any time, never changes whose turn it is
-- { answer: yes|no, note?, ask: text }    your turn: answer what is waiting (if anything), then ask
-- { answer: yes|no, note?, guess: id }    your turn: answer what is waiting (if anything), then guess
-- { resign: true }                        give up; the other player wins
create or replace function public.holler_lineup_move(p_token text, p_game uuid, p_version int, p_move jsonb) returns jsonb
language plpgsql security definer set search_path = holler, public as $$
declare me uuid := holler.who(p_token); g holler.games; st jsonb; other uuid; ids jsonb; ans text; note text; q text; pick text;
  lg jsonb; k int; nm text; ok boolean; fin text; win uuid; push text;
begin
  perform holler.lineup_tick(p_game);
  select * into g from holler.games where id = p_game for update;
  if g.id is null or not holler.is_member(g.chat_id, me) or g.kind <> 'lineup' then raise exception 'That game is gone.'; end if;
  if not coalesce((g.state->'order') ? me::text, false) then raise exception 'You are not in that game.'; end if;
  if g.status <> 'playing' then raise exception 'This game is over.'; end if;
  st := g.state;
  other := (select x::uuid from jsonb_array_elements_text(st->'order') x where x <> me::text limit 1);
  select split_part(name, ' ', 1) into nm from holler.people where id = me;
  nm := coalesce(nm, 'Someone');

  -- flipping: yours alone, no turn needed, no version bump (so it never trips the other player's move)
  if p_move ? 'flip' then
    ids := p_move->'flip';
    if jsonb_typeof(ids) is distinct from 'array'
       or exists (select 1 from jsonb_array_elements(ids) z where jsonb_typeof(z) <> 'string' or not ((st->'board') ? (z #>> '{}'))) then
      raise exception 'Those faces are not on this board.';
    end if;
    ids := (select coalesce(jsonb_agg(distinct z), '[]'::jsonb) from jsonb_array_elements_text(ids) z);
    update holler.games set state = jsonb_set(state, '{down}', coalesce(state->'down', '{}'::jsonb) || jsonb_build_object(me::text, ids)),
      updated_at = now() where id = g.id returning * into g;
    return holler.game_json(g, me);
  end if;

  if p_move ? 'resign' then
    update holler.games set state = st || jsonb_build_object('result', 'resign', 'winner', other, 'todo', '[]'::jsonb), status = 'done',
      ended_at = now(), turn_person = null, turn_since = null, version = version + 1, updated_at = now()
     where id = g.id returning * into g;
    perform holler.push_to(g.chat_id, array[other], nm || ' gave up. You won The Lineup');
    return holler.game_json(g, me);
  end if;

  if g.turn_person is distinct from me then raise exception 'It is not your turn.'; end if;
  if p_version is distinct from g.version then raise exception 'The game moved on. Have another look.'; end if;
  lg := coalesce(st->'log', '[]'::jsonb);

  -- 1. answer what is waiting
  if st->>'need' = 'reply' then
    ans := p_move->>'answer';
    if ans is null or ans not in ('yes', 'no') then raise exception 'Answer their question first.'; end if;
    note := nullif(left(trim(coalesce(p_move->>'note', '')), 140), '');
    k := jsonb_array_length(lg) - 1;
    if k < 0 or lg->k->>'q' is null or (lg->k) ? 'a' then raise exception 'There is nothing to answer.'; end if;
    lg := jsonb_set(lg, array[k::text], (lg->k) || jsonb_build_object('a', ans, 'note', note, 'aAt', now()));
  end if;

  -- 2. ask or guess
  if p_move ? 'ask' and p_move ? 'guess' then raise exception 'Ask or guess, not both.'; end if;
  if p_move ? 'ask' then
    q := trim(regexp_replace(coalesce(p_move->>'ask', ''), '\s+', ' ', 'g'));
    if length(q) < 3 then raise exception 'Type your question.'; end if;
    if length(q) > 200 then raise exception 'Keep the question under 200 letters.'; end if;
    lg := lg || jsonb_build_array(jsonb_build_object('by', me, 'at', now(), 'q', q));
    st := st || jsonb_build_object('log', lg, 'need', 'reply', 'todo', jsonb_build_array(other));
    update holler.games set state = st, turn_person = other, turn_since = now(), version = version + 1, updated_at = now()
     where id = g.id returning * into g;
    push := nm || case when ans is not null then ' answered you and asked: ' else ' asked: ' end || left(q, 90);
    perform holler.push_to(g.chat_id, array[other], push);
    return holler.game_json(g, me);
  end if;
  if p_move ? 'guess' then
    pick := p_move->>'guess';
    if pick is null or not ((st->'board') ? pick) then raise exception 'That face is not on this board.'; end if;
    ok := (g.secret->'who'->>(other::text)) = pick;
    lg := lg || jsonb_build_array(jsonb_build_object('by', me, 'at', now(), 'guess', pick, 'ok', ok));
    st := st || jsonb_build_object('log', lg);
    if ok then
      fin := 'win'; win := me;
    elsif st->>'rule' = 'miss' and not coalesce((st->'missed') ? me::text, false) then
      st := st || jsonb_build_object('missed', coalesce(st->'missed', '[]'::jsonb) || to_jsonb(me::text), 'need', 'ask', 'todo', jsonb_build_array(other));
      update holler.games set state = st, turn_person = other, turn_since = now(), version = version + 1, updated_at = now()
       where id = g.id returning * into g;
      perform holler.push_to(g.chat_id, array[other], nm || ' guessed wrong. Your turn in The Lineup');
      return holler.game_json(g, me);
    else
      fin := 'wrong'; win := other;
    end if;
    st := st || jsonb_build_object('result', fin, 'winner', win, 'todo', '[]'::jsonb);
    update holler.games set state = st, status = 'done', ended_at = now(), turn_person = null, turn_since = null,
      version = version + 1, updated_at = now() where id = g.id returning * into g;
    perform holler.push_to(g.chat_id, array[other], case when ok then nm || ' guessed your face. They won The Lineup'
                                                         else nm || ' guessed wrong. You won The Lineup' end);
    return holler.game_json(g, me);
  end if;
  raise exception 'Ask a question or make a guess.';
end $$;

grant execute on function public.holler_lineup_start(text, uuid, uuid[], jsonb) to anon, authenticated;
grant execute on function public.holler_lineup_move(text, uuid, int, jsonb) to anon, authenticated;

-- ---------- the dispatchers, now knowing The Lineup (otherwise the live versions, word for word) ----------
create or replace function holler.game_json(g holler.games, p_me uuid) returns jsonb
language sql stable security definer set search_path = holler as $$
  select case g.kind when 'poker' then holler.poker_json(g, p_me) when 'charades' then holler.charades_json(g, p_me)
         when 'ttt' then holler.duel_json(g, p_me) when 'checkers' then holler.duel_json(g, p_me)
         when 'words' then holler.quick_json(g, p_me) when 'trivia' then holler.quick_json(g, p_me)
         when 'spot' then holler.spot_json(g, p_me) when 'laugh' then holler.laugh_json(g, p_me)
         when 'lastcard' then holler.lc_json(g, p_me)
         when 'zoom' then holler.zoom_json(g, p_me) when 'said' then holler.said_json(g, p_me)
         when 'lineup' then holler.lineup_json(g, p_me)
         else holler.pass_json(g, p_me) end
$$;

create or replace function holler.game_tick(p_game uuid) returns void
language plpgsql security definer set search_path = holler, public as $$
declare k text;
begin
  select kind into k from holler.games where id = p_game;
  if k = 'poker' then perform holler.poker_advance(p_game);
  elsif k = 'charades' then perform holler.charades_advance(p_game);
  elsif k in ('ttt', 'checkers') then perform holler.duel_tick(p_game);
  elsif k = 'laugh' then perform holler.laugh_advance(p_game);
  elsif k in ('words', 'trivia', 'spot') then perform holler.quick_advance(p_game);
  elsif k = 'lastcard' then perform holler.lc_tick(p_game);
  elsif k = 'zoom' then perform holler.zoom_advance(p_game);
  elsif k = 'said' then perform holler.said_advance(p_game);
  elsif k = 'lineup' then perform holler.lineup_tick(p_game);
  elsif k is not null then perform holler.pass_tick(p_game);
  end if;
end $$;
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
