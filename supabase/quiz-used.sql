-- 12-03: which Trivia / On The Spot questions this person has already seen, across every chat they are in.
-- The repeat guard used to live only on the phone that started a game, so a game a friend started (or a
-- new phone) brought back questions you had just had. Ids only (the bank lives in the app). A game still
-- being played counts only when you started it, so nothing leaks about a round still open to you.
create or replace function public.holler_quiz_used(p_token text) returns jsonb
language plpgsql stable security definer set search_path to 'holler', 'public' as $function$
declare me uuid := holler.who(p_token);
begin
  return coalesce((
    select jsonb_agg(x.id order by x.at)
    from (
      select q.id, max(g.created_at) at
      from holler.games g
      join holler.members m on m.chat_id = g.chat_id and m.person_id = me
      cross join lateral (
        select jsonb_array_elements_text(g.secret->'qids') id where g.kind = 'trivia' and jsonb_typeof(g.secret->'qids') = 'array'
        union all
        select jsonb_array_elements_text(e.value) from jsonb_each(case when g.kind = 'spot' and jsonb_typeof(g.secret->'qids') = 'object' then g.secret->'qids' else '{}'::jsonb end) e
      ) q
      where g.kind in ('trivia', 'spot') and (g.status <> 'playing' or g.created_by = me)
        and g.created_at > now() - interval '2 years'
      group by q.id
    ) x), '[]'::jsonb);
end $function$;
revoke all on function public.holler_quiz_used(text) from public;
grant execute on function public.holler_quiz_used(text) to anon, authenticated;
