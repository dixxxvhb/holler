-- 12-03: the last watcher's face clip in Don't Laugh is kept. Their "watched" lands first and ends the
-- round (status 'done'); the face clip lands a few seconds later through the outbox and used to be refused
-- with "That game is over", so the proof was lost and the send sat failed. A face clip is now taken while
-- the game is done too, as long as that person really watched that clip. Body otherwise the live one (read 12-03).
create or replace function holler.laugh_take_turn(p_polo uuid, p_me uuid, p_game uuid, p_fx jsonb) returns void
language plpgsql security definer set search_path to 'holler', 'public' as $function$
declare g holler.games; st jsonb; actor text := p_fx->>'of'; nm text; e jsonb;
begin
  perform holler.laugh_advance(p_game);
  select * into g from holler.games where id = p_game for update;
  if not coalesce((g.state->'order') ? p_me::text, false) then raise exception 'You are not in that game.'; end if;
  if actor is null then
    if g.status <> 'playing' then raise exception 'That game is over, so this one was not sent.'; end if;
    if coalesce((g.state->'acts') ? p_me::text, false) then raise exception 'You already recorded yours.'; end if;
    update holler.polos set game_id = g.id, game_turn = holler.order_idx(g.state->'order', p_me) where id = p_polo;
    st := jsonb_set(g.state, '{acts}', coalesce(g.state->'acts', '{}'::jsonb) || jsonb_build_object(p_me::text, jsonb_build_object('polo', p_polo, 'at', now())));
    st := jsonb_set(st, '{watches}', coalesce(st->'watches', '{}'::jsonb) || jsonb_build_object(p_me::text, coalesce(st->'watches'->(p_me::text), '{}'::jsonb)));
    update holler.games set state = st, version = version + 1, updated_at = now() where id = g.id;
    select split_part(name, ' ', 1) into nm from holler.people where id = p_me;
    perform holler.push_to(g.chat_id, array(select x::uuid from jsonb_array_elements_text(g.state->'order') x where x <> p_me::text),
      coalesce(nm, 'Someone') || ' sent a Don''t Laugh clip. Keep a straight face.');
  else
    if actor = p_me::text or not coalesce((g.state->'acts') ? actor, false) then raise exception 'That clip is gone.'; end if;
    e := coalesce(g.state->'watches'->actor->(p_me::text), '{}'::jsonb);
    -- done is fine for a face filmed while watching (the watch itself may be what ended the round)
    if g.status <> 'playing' and (g.status <> 'done' or not coalesce((e->>'done')::boolean, false)) then raise exception 'That game is over, so this one was not sent.'; end if;
    if e ? 'polo' then raise exception 'You already sent your face for this one.'; end if;
    update holler.polos set game_id = g.id, game_turn = 100 + holler.order_idx(g.state->'order', p_me) where id = p_polo;
    update holler.games set state = jsonb_set(state, array['watches', actor, p_me::text], e || jsonb_build_object('polo', p_polo)),
      version = version + 1, updated_at = now() where id = g.id;
  end if;
  perform holler.laugh_advance(p_game);
end $function$;
