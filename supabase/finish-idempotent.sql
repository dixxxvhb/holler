-- 12-03: finishing a holler twice is fine. If the network drops after the server marked a holler ready
-- but before the phone heard back, the phone's retry used to get 'polo not found': the tile showed
-- Retry/Delete, and Delete took down a holler that had already gone out. Now a second finish by the same
-- sender just hands back the finished holler. Body otherwise identical to the live function (read 12-03).
create or replace function public.holler_finish_polo(p_token text, p_polo uuid, p_duration real, p_w integer, p_h integer, p_transcript text, p_effects jsonb, p_has_thumb boolean)
returns jsonb language plpgsql security definer set search_path to 'holler', 'public' as $function$
declare me uuid := holler.who(p_token); po holler.polos; sz bigint; rt uuid;
begin
  -- already finished by this sender (a retry after a lost answer): hand it back as it is
  select * into po from holler.polos where id = p_polo and author_id = me and status = 'ready';
  if po.id is not null then return holler.polo_json(po); end if;
  -- never publish an empty recording (an iPhone can hand back a 0-byte file from a very short take)
  select coalesce((o.metadata->>'size')::bigint, 0) into sz from storage.objects o
    join holler.polos x on x.path = o.name where x.id = p_polo and o.bucket_id = 'holler';
  if coalesce(sz, 0) < 1000 then raise exception 'That holler came out empty. Please record it again.'; end if;
  select * into po from holler.polos where id = p_polo and author_id = me and status = 'uploading';
  if po.id is null then raise exception 'polo not found'; end if;
  if p_effects ? 'game' then perform holler.game_take_turn(p_polo, me, p_effects); end if;
  if p_effects ? 'reactTo' then
    begin rt := (p_effects->>'reactTo')::uuid; exception when others then rt := null; end;
    update holler.polos set react_to = rt where id = p_polo
      and exists (select 1 from holler.polos o where o.id = rt and o.chat_id = po.chat_id);
  end if;
  update holler.polos set status = 'ready', ready_at = now(), duration = p_duration, width = p_w, height = p_h,
    transcript = nullif(left(p_transcript, 20000), ''), effects = coalesce(p_effects, '{}'::jsonb) #- '{game,word}',
    thumb_path = case when p_has_thumb then thumb_path end
  where id = p_polo and author_id = me and status = 'uploading' returning * into po;
  if po.id is null then raise exception 'polo not found'; end if;
  if po.game_id is null then update holler.chats set last_polo_at = now() where id = po.chat_id; end if;
  insert into holler.views (polo_id, person_id) values (po.id, me) on conflict do nothing;
  return holler.polo_json(po);
end $function$;
