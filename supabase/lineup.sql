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
