// The Lineup: a Guess Who style duel built for obscure questions. Rules live in supabase/lineup.sql; the people live in
// content/lineup.ts. One visit = see their answer, flip faces down, answer their question, then ask one or guess.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, lineupBoard, lineupLog, type ChatFull, type Game, type LineupEntry, type LineupMove, type Person } from '../lib/api';
import { send as liveSend } from '../lib/live';
import { Avatar, Sheet, ago, ask, toast } from '../ui/bits';
import { Icon } from '../ui/icons';
import { CAST_BY_ID, FILE_LABEL, dealBoard, type Suspect } from './content/lineup';
import { Face } from './Face';
import { first, personIn } from './roundLogic';
import './games.css';
import './lineup.css';

const hours6 = (iso: string | null | undefined) => !!iso && Date.now() - new Date(iso).getTime() < 6 * 3600e3;
const nameOf = (id: string | null | undefined) => (id && CAST_BY_ID[id]?.name.split(' ')[0]) || 'someone';

// ---------------------------------------------------------------- start
export function LineupStart({ open, onClose, chat, me, onStarted }: {
  open: boolean; onClose: () => void; chat: ChatFull; me: Person; onStarted: (g: Game) => void;
}) {
  const others = useMemo(() => chat.members.filter(m => m.id !== me.id), [chat.members, me.id]);
  const [who, setWho] = useState<string | null>(null);
  const [meFirst, setMeFirst] = useState(true);
  const [rule, setRule] = useState<'classic' | 'miss'>('classic');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setWho(others.length === 1 ? others[0].id : null); }, [open, others.map(o => o.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const them = others.find(o => o.id === who);
  const start = async () => {
    if (!who) return;
    setBusy(true);
    try {
      const g = await api.lineupStart(chat.id, meFirst ? [me.id, who] : [who, me.id], { board: dealBoard(), rule });
      liveSend(chat.id, 'chat', { game: g.id });
      onStarted(g);
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };
  return (
    <Sheet open={open} onClose={onClose} title="The Lineup">
      <p className="g-sub">You each get a secret face from the same 24. Take turns asking yes or no questions, the weirder the better.
        Every face has a full file, so &ldquo;would they return a shopping cart?&rdquo; has a real answer. Flip down who it can&rsquo;t be, then guess.</p>
      <span className="lbl">Play with</span>
      <div className="g-order-tools">
        {others.map(o => <button key={o.id} className={`chip ${who === o.id ? 'on' : ''}`} onClick={() => setWho(o.id)}><Avatar p={o} size={18} /> {first(o)}</button>)}
      </div>
      <span className="lbl">First question</span>
      <div className="seg g-seg">
        <button className={meFirst ? 'on' : ''} onClick={() => setMeFirst(true)}>Me</button>
        <button className={!meFirst ? 'on' : ''} onClick={() => setMeFirst(false)}>{them ? first(them) : 'Them'}</button>
      </div>
      <span className="lbl">A wrong guess</span>
      <div className="seg g-seg">
        <button className={rule === 'classic' ? 'on' : ''} onClick={() => setRule('classic')}>Loses the game</button>
        <button className={rule === 'miss' ? 'on' : ''} onClick={() => setRule('miss')}>One free miss</button>
      </div>
      <p className="g-meta lu-rule-note">{rule === 'classic' ? 'The classic rule. Only guess when you are sure.' : 'Your first wrong guess only costs your turn. The second one loses.'}</p>
      <button className="btn g-go wide" disabled={busy || !who} onClick={() => void start()}>{meFirst ? 'Deal and ask my first question' : 'Deal the faces'}</button>
    </Sheet>
  );
}

// ---------------------------------------------------------------- the game page
export function LineupPage({ game, chat, me, float, onClose, onChanged, onRematch }: {
  game: Game; chat: ChatFull; me: Person; float?: boolean; onClose: () => void; onChanged: (g: Game) => void; onRematch: (g: Game) => void;
}) {
  const person = personIn(chat, me);
  const playing = game.status === 'playing';
  const inGame = game.order.includes(me.id);
  const myTurn = playing && game.turnPerson === me.id;
  const other = game.order.find(id => id !== me.id) || game.order[1];
  const board = lineupBoard(game);
  const log = lineupLog(game);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [file, setFile] = useState<string | null>(null);      // whose file is open
  const [quick, setQuick] = useState(false);                  // tap flips instead of opening the file
  const [guessing, setGuessing] = useState(false);            // tap picks your guess
  const [find, setFind] = useState('');
  const [answer, setAnswer] = useState<'yes' | 'no' | null>(null);
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => { void api.game(game.id).then(onChanged).catch(() => {}); }, [game.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAnswer(null); setNote(''); setGuessing(false); }, [game.version]);

  // face-down is yours alone: shown at once, saved a moment later
  const [down, setDown] = useState<Set<string>>(() => new Set(game.down || []));
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { if (!dirty.current) setDown(new Set(game.down || [])); }, [game.down?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveDown = (next: Set<string>) => {
    setDown(next); dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api.lineupMove(game.id, 0, { flip: [...next] }).then(g => { dirty.current = false; onChanged(g); liveSend(chat.id, 'chat', { game: g.id }); })
        .catch(e => { dirty.current = false; toast((e as Error).message); });
    }, 500);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const flip = (id: string) => { if (!playing || !inGame) return; const n = new Set(down); if (n.has(id)) n.delete(id); else n.add(id); saveDown(n); };

  const act = async (move: LineupMove, done?: string) => {
    setBusy(true);
    try { const g = await api.lineupMove(game.id, game.version, move); onChanged(g); liveSend(chat.id, 'chat', { game: g.id }); if (done) toast(done); return g; }
    catch (e) { toast((e as Error).message); void api.game(game.id).then(onChanged).catch(() => {}); return null; }
    finally { setBusy(false); }
  };

  // what is waiting on me, and how my last question went
  const pending = myTurn && game.need === 'reply' ? log[log.length - 1] : null;
  const myLastQ = [...log].reverse().find(e => e.by === me.id && e.q);
  const lastAnswered = myLastQ && myLastQ.a ? myLastQ : null;
  const needAnswer = !!pending && !answer;
  const sendAsk = async () => {
    const text = q.trim(); if (text.length < 3) { toast('Type your question.'); return; }
    const g = await act({ ...(pending ? { answer: answer!, note: note.trim() || undefined } : {}), ask: text });
    if (g) setQ('');
  };
  const sendGuess = async (id: string) => {
    const miss = game.rule === 'miss' && !(game.missed || []).includes(me.id);
    const ok = await ask({ title: `Guess ${CAST_BY_ID[id]?.name || id}?`, body: miss ? 'If you are wrong, you lose your turn. That is your one free miss.' : 'If you are wrong, you lose the game.', yes: 'Guess', no: 'Not yet', danger: !miss });
    if (!ok) return;
    setGuessing(false);
    const g = await act({ ...(pending ? { answer: answer!, note: note.trim() || undefined } : {}), guess: id });
    if (g && g.status === 'playing') toast(`Not ${nameOf(id)}. ${first(person(other))} is up.`);
  };
  const rematch = async () => {
    setBusy(true);
    try {
      const g = await api.lineupStart(chat.id, [game.order[1], game.order[0]], { board: dealBoard(), rule: game.rule || 'classic' });
      liveSend(chat.id, 'chat', { game: g.id }); onRematch(g);
    } catch (e) { toast((e as Error).message); }
    setBusy(false);
  };

  // find in files
  const needle = find.trim().toLowerCase();
  const hits = useMemo(() => {
    if (needle.length < 2) return null;
    return new Set(board.filter(id => { const s = CAST_BY_ID[id]; return s && [s.name, s.job, s.from, s.line, ...Object.values(s.f)].some(t => t.toLowerCase().includes(needle)); }));
  }, [needle, board.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const tap = (id: string) => {
    if (guessing) { void sendGuess(id); return; }
    if (quick && playing && inGame) { flip(id); return; }
    setFile(id);
  };

  const standing = (id: string) => (game.standing?.[id] ?? board.length);
  const mine = game.mine ? CAST_BY_ID[game.mine] : null;
  const secrets = game.secrets || null;
  const status = !playing
    ? game.result === 'idle' ? 'Ended. Nobody went for a week.'
      : game.result === 'resign' ? (game.winner === me.id ? `${first(person(other))} gave up. You win.` : inGame ? 'You gave up' : `${first(person(game.winner || ''))} wins`)
      : game.winner === me.id ? (game.result === 'wrong' ? `${first(person(other))} guessed wrong. You win.` : 'You got it. You win.')
      : game.winner ? (game.result === 'wrong' ? (inGame ? 'Wrong guess. You lose.' : `${first(person(game.winner))} wins`) : `${first(person(game.winner))} got it`)
      : 'Game over'
    : myTurn ? (pending ? 'Answer, then ask' : 'Your question') : `${first(person(game.turnPerson || ''))}'s turn`;

  return (
    <div className={`g-page lu-page${float ? ' float' : ''}`}>
      <header className="g-head">
        <button className="icon-btn g-back" onClick={onClose} aria-label="Back"><Icon name="back" /></button>
        <h2>The Lineup</h2>
      </header>

      <div className="d-players">
        {game.order.map(id => (
          <div key={id} className={`d-player ${playing && game.turnPerson === id ? 'up' : ''} ${game.winner === id ? 'won' : ''}`}>
            <Avatar p={person(id)} size={34} />
            <span><b>{id === me.id ? 'You' : first(person(id))}</b><em>{standing(id)} standing{(game.missed || []).includes(id) ? ' · missed once' : ''}</em></span>
          </div>
        ))}
      </div>
      <p className={`d-status ${myTurn ? 'mine' : ''}`}>{status}</p>

      {!playing && secrets && (
        <div className="lu-reveal">
          {game.order.map(id => { const s = CAST_BY_ID[secrets[id]]; return s && (
            <button key={id} className="lu-reveal-card" onClick={() => setFile(s.id)}>
              <Face look={s.look} className="lu-reveal-face" title={s.name} />
              <span><small>{id === me.id ? 'You were' : `${first(person(id))} was`}</small><b>{s.name}</b></span>
            </button>); })}
        </div>
      )}

      {playing && mine && (
        <button className="lu-mine" onClick={() => setFile(mine.id)}>
          <Face look={mine.look} className="lu-mine-face" title={mine.name} />
          <span><small>Your secret face. Answer as them.</small><b>{mine.name}</b><em>{mine.job} · tap for the file</em></span>
        </button>
      )}

      {playing && inGame && lastAnswered && (
        <div className={`lu-answer ${lastAnswered.a}`}>
          <small>You asked {first(person(other))}</small>
          <p>&ldquo;{lastAnswered.q}&rdquo;</p>
          <b>{lastAnswered.a === 'yes' ? 'Yes' : 'No'}</b>
          {lastAnswered.note && <em>&ldquo;{lastAnswered.note}&rdquo;</em>}
          <span className="lu-answer-tip">Flip down everyone it can&rsquo;t be.</span>
        </div>
      )}

      {pending && (
        <div className="lu-turn">
          <small>{first(person(other))} asks</small>
          <p className="lu-q">&ldquo;{pending.q}&rdquo;</p>
          {mine && <button className="link-btn lu-check" onClick={() => setFile(mine.id)}>Check {mine.name.split(' ')[0]}&rsquo;s file</button>}
          <div className="lu-yn">
            <button className={`lu-yes ${answer === 'yes' ? 'on' : ''}`} onClick={() => setAnswer('yes')}>Yes</button>
            <button className={`lu-no ${answer === 'no' ? 'on' : ''}`} onClick={() => setAnswer('no')}>No</button>
          </div>
          {answer && <input className="field lu-note" maxLength={140} value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note if it's a judgment call (optional)" />}
        </div>
      )}

      {myTurn && (
        <div className={`lu-ask ${needAnswer ? 'wait' : ''}`}>
          <small>{needAnswer ? 'Then ask yours' : 'Your question'}</small>
          <textarea className="field lu-qfield" rows={2} maxLength={200} value={q} disabled={needAnswer} onChange={e => setQ(e.target.value)}
            placeholder="Would they cry at a dog movie?" />
          <div className="lu-ask-row">
            <button className="btn g-go" disabled={busy || needAnswer || q.trim().length < 3} onClick={() => void sendAsk()}><Icon name="send" size={18} /> Ask</button>
            <button className={`btn ${guessing ? 'lu-guessing' : ''}`} disabled={busy || needAnswer} onClick={() => setGuessing(g => !g)}>{guessing ? 'Cancel guess' : 'Make a guess'}</button>
          </div>
          {guessing && <p className="lu-hint">Tap the face you think is theirs.</p>}
        </div>
      )}

      {playing && !myTurn && inGame && game.turnPerson && (
        <button className="btn wide" disabled={busy || hours6(game.nudgedAt)} onClick={() => void api.gameNudge(game.id).then(g => { onChanged(g); toast(`Nudged ${first(person(other))}`); }).catch(e => toast((e as Error).message))}>
          {hours6(game.nudgedAt) ? `Nudged ${ago(game.nudgedAt!)}` : `Nudge ${first(person(other))}`}
        </button>
      )}

      <div className="lu-tools">
        <input className="field lu-find" value={find} onChange={e => setFind(e.target.value)} placeholder="Search the files" aria-label="Search the files" />
        {playing && inGame && <button className={`chip ${quick ? 'on' : ''}`} onClick={() => setQuick(v => !v)}>{quick ? 'Tap flips' : 'Tap reads'}</button>}
      </div>
      {hits && <p className="g-meta lu-hits">{hits.size ? `${hits.size} ${hits.size === 1 ? 'file mentions' : 'files mention'} "${find.trim()}"` : `No file mentions "${find.trim()}"`}</p>}

      <div className={`lu-board ${guessing ? 'guessing' : ''}`}>
        {board.map(id => {
          const s = CAST_BY_ID[id]; if (!s) return null;
          const isDown = playing ? down.has(id) : (game.downs?.[me.id] || []).includes(id);
          const theirs = !playing && secrets && secrets[other] === id;
          const myFace = !playing && secrets && secrets[me.id] === id;
          return (
            <button key={id} className={`lu-card ${isDown ? 'down' : ''} ${hits && !hits.has(id) ? 'dim' : ''} ${hits?.has(id) ? 'hit' : ''} ${theirs ? 'theirs' : ''} ${myFace ? 'myface' : ''}`}
              onClick={() => tap(id)} aria-label={`${s.name}${isDown ? ', flipped down' : ''}`}>
              <Face look={s.look} className="lu-face" />
              <span className="lu-name">{s.name.split(' ')[0]}</span>
            </button>
          );
        })}
      </div>
      <p className="g-foot">{!playing || !inGame ? 'Tap any face to read their file.'
        : `${quick ? 'Tap a face to flip it down or stand it back up.' : 'Tap a face to read their file. Switch to "Tap flips" to flip faster.'} Only you see who you flipped. ${first(person(other))} sees how many you have standing.`}</p>

      {log.length > 0 && (
        <section className="lu-log">
          <span className="lbl">Every question so far</span>
          {log.map((e, i) => <LogRow key={i} e={e} me={me} person={person} />)}
        </section>
      )}

      {!playing && inGame && <button className="btn g-go wide" disabled={busy} onClick={() => void rematch()}>Rematch, new faces ({first(person(game.order[1]))} asks first)</button>}
      {playing && inGame && (
        <button className="link-btn g-endgame" disabled={busy} onClick={() => { if (!sure) { setSure(true); setTimeout(() => setSure(false), 4000); return; } void act({ resign: true }); }}>
          {sure ? `Tap again to give up. ${first(person(other))} wins.` : 'Give up'}
        </button>
      )}

      <FileSheet id={file} onClose={() => setFile(null)} board={board} down={down} canFlip={playing && inGame} onFlip={flip} onOpen={setFile}
        needle={needle} tag={file && file === game.mine && playing ? 'Your secret face' : !playing && secrets ? (secrets[other] === file ? `${first(person(other))}'s face` : secrets[me.id] === file ? 'Your face' : undefined) : undefined}
        onGuess={myTurn && !needAnswer ? (id => { setFile(null); void sendGuess(id); }) : undefined} />
    </div>
  );
}

function LogRow({ e, me, person }: { e: LineupEntry; me: Person; person: (id: string) => Person | undefined }) {
  const who = e.by === me.id ? 'You' : first(person(e.by));
  if (e.guess) return (
    <div className={`lu-log-row guess ${e.ok ? 'ok' : 'miss'}`}>
      <Avatar p={person(e.by)} size={26} />
      <span><b>{who} guessed {CAST_BY_ID[e.guess]?.name || e.guess}</b><em>{e.ok ? 'Right' : 'Wrong'} · {ago(e.at)}</em></span>
    </div>
  );
  return (
    <div className="lu-log-row">
      <Avatar p={person(e.by)} size={26} />
      <span><b>&ldquo;{e.q}&rdquo;</b><em>{who} asked · {ago(e.at)}{e.note ? ` · "${e.note}"` : ''}</em></span>
      {e.a ? <i className={`lu-chip ${e.a}`}>{e.a === 'yes' ? 'Yes' : 'No'}</i> : <i className="lu-chip wait">...</i>}
    </div>
  );
}

// ---------------------------------------------------------------- one person's file
function FileSheet({ id, onClose, board, down, canFlip, onFlip, onOpen, needle, tag, onGuess }: {
  id: string | null; onClose: () => void; board: string[]; down: Set<string>; canFlip: boolean; onFlip: (id: string) => void; onOpen: (id: string) => void;
  needle: string; tag?: string; onGuess?: (id: string) => void;
}) {
  const s: Suspect | undefined = id ? CAST_BY_ID[id] : undefined;
  const i = id ? board.indexOf(id) : -1;
  const step = (d: number) => { if (i < 0) return; onOpen(board[(i + d + board.length) % board.length]); };
  const touch = useRef<number | null>(null);
  const mark = (t: string) => {
    if (needle.length < 2) return t;
    const k = t.toLowerCase().indexOf(needle); if (k < 0) return t;
    return <>{t.slice(0, k)}<mark>{t.slice(k, k + needle.length)}</mark>{t.slice(k + needle.length)}</>;
  };
  return (
    <Sheet open={!!s} onClose={onClose} title={s ? s.name : ''} className="lu-file">
      {s && (
        <div onTouchStart={e => { touch.current = e.touches[0].clientX; }}
          onTouchEnd={e => { if (touch.current == null) return; const dx = e.changedTouches[0].clientX - touch.current; touch.current = null; if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1); }}>
          <div className="lu-file-top">
            <Face look={s.look} className={`lu-file-face ${down.has(s.id) ? 'down' : ''}`} title={s.name} />
            <div className="lu-file-id">
              {tag && <i className="lu-tag">{tag}</i>}
              <b>{s.age}, {s.job}</b>
              <span>{s.from}</span>
              <p>{s.line}</p>
            </div>
          </div>
          <dl className="lu-facts">
            {FILE_LABEL.map(([k, label]) => (
              <div key={k} className={needle.length >= 2 && s.f[k].toLowerCase().includes(needle) ? 'hit' : ''}><dt>{label}</dt><dd>{mark(s.f[k])}</dd></div>
            ))}
          </dl>
          <div className="lu-file-bar">
            <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous face"><Icon name="back" /></button>
            {canFlip && <button className="btn" onClick={() => onFlip(s.id)}>{down.has(s.id) ? 'Stand back up' : 'Flip down'}</button>}
            {onGuess && <button className="btn g-go" onClick={() => onGuess(s.id)}>Guess {s.name.split(' ')[0]}</button>}
            <button className="icon-btn lu-next" onClick={() => step(1)} aria-label="Next face"><Icon name="back" /></button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
