import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../App';
import { api, peekChat, prefetch, type ChatFull, type Game, type Person, type Polo } from '../lib/api';
import { onLive, onPresence, onReconnect, presenceOf, send as liveSend, setStatus } from '../lib/live';
import { onOutbox, outgoing, sendRecording, sendText, undo, UNDO_MS } from '../lib/outbox';
import { Studio, MAX_BYTES, MAX_SEC, cancelRelease, holdWhile, probeFile, releaseMedia, releaseSoon, type Recording, type Stroke } from '../lib/studio';
import { KINDS, LOOKS, lookId, lookOf, type LookId, type LookKind } from '../lib/looks';
import { VOICES, type VoiceId } from '../lib/voice';
import { Captioner, isIOS, speechSupported, type Seg } from '../lib/speech';
import { pop, recStart, recStop } from '../lib/sound';
import { Avatar, Sheet, ago, ask, chatTitle, clock, toast, tone } from './bits';
import { Icon } from './icons';
import { isSimple, setSimple, routeInMemory, camMode, setCamMode, type CamMode } from '../lib/device';
import { Player } from './Player';
import { Thread } from './Thread';
import './thread.css';
import { ChatInfo } from './ChatInfo';
import { TILE_NAME, isDuel, isQuick, isTurns, markUsed, owes, roleOf, tileLine, usedIn } from '../games/roundLogic';
import type { CharadesAct } from '../lib/api';
import { DECKS, type Card, type Deck } from '../games/content/cardDecks';
import { loadGames, useGames } from '../games/load';
import '../games/games.css';

const INK = ['#ffffff', '#111111', '#ff6a3d', '#ffb02e', '#c6f432', '#4fd1a5', '#4cb3ff', '#9b7bff', '#ff7aa2'];

type Panel = null | 'looks' | 'voice' | 'draw' | 'text' | 'more' | 'card';

export function ChatScreen({ chatId }: { chatId: string }) {
  const { home, go, refresh, route } = useApp();
  const me = home!.me;
  const prefs = me.prefs || {};
  // a chat opened before this session paints at once from memory; the server's copy replaces it a moment later
  const [chat, setChat] = useState<ChatFull | null>(() => peekChat(chatId));
  // the games are their own download; G is null for the first moment in a room, and nothing below needs it before a game is open
  const [G, loadG] = useGames();
  // what home already knows paints the room at once: its own color, name and faces (no flash of the wrong color while it loads)
  const seed = home!.chats.find(c => c.id === chatId) || null;
  const shell = chat || seed;
  const [err, setErr] = useState('');
  const [, bump] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const studio = useRef<Studio | null>(null);
  const [camState, setCamState] = useState<'off' | 'starting' | 'on' | 'denied'>('off');
  const [panel, setPanel] = useState<Panel>(null);
  // on a short phone an open panel squeezes the rail: keep the tool that is on in view
  const railRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const rail = railRef.current, on = rail?.querySelector<HTMLElement>('.rail-btn.on');
    if (!rail || !on) return;
    // only the rail scrolls (scrollIntoView could nudge the whole page on iPhone)
    const t = window.setTimeout(() => {
      const below = on.offsetTop + on.offsetHeight - (rail.scrollTop + rail.clientHeight);
      const above = rail.scrollTop - on.offsetTop;
      if (below > 0) rail.scrollBy({ top: below + 4, behavior: 'smooth' }); else if (above > 0) rail.scrollBy({ top: -above - 4, behavior: 'smooth' });
    }, 260);
    return () => clearTimeout(t);
  }, [panel]);
  const [look, setLook] = useState<LookId>(lookId(prefs.look));
  const [voice, setVoice] = useState<VoiceId>((prefs.voice as VoiceId) || 'none');
  // how this phone takes part: camera, voice only, or notes and games (a camera that won't behave shouldn't lock anyone out)
  const [cam, setCam] = useState<CamMode>(camMode());
  const [camSheet, setCamSheet] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const aOnly = audioOnly || cam === 'voice';
  const [recording, setRecording] = useState(false);
  const recordingRef = useRef(false); recordingRef.current = recording; // for calls from timers that hold an old render
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [ink, setInk] = useState(INK[2]);
  const [inkW, setInkW] = useState(10);
  const [text, setText] = useState('');
  const [textStyle, setTextStyle] = useState<'pill' | 'bold' | 'type'>('pill');
  const [textColor, setTextColor] = useState('#ffffff');
  const [textY, setTextY] = useState(0.72);
  const [player, setPlayer] = useState<{ list: Polo[]; start: number } | null>(null);
  const [info, setInfo] = useState(route[2] === 'invite');
  const [typing, setTyping] = useState(false);
  const [msg, setMsg] = useState('');
  const [caption, setCaption] = useState('');
  const [review, setReview] = useState<{ rec: Recording; segs: Seg[]; url: string } | null>(null);
  const captioner = useRef<Captioner | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tickRef = useRef(0);
  const [paused, setPaused] = useState(false);
  const awayPaused = useRef(false);
  const local = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
  const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
  const [timer, setTimer] = useState(() => Number(local('holler.timer', '0')));
  const [countdown, setCountdown] = useState(0);
  const countRef = useRef(0);
  const [ring, setRing] = useState(() => local('holler.ring', '0') === '1');
  const [held, setHeld] = useState(false);
  // ---- Play ----
  const [playOpen, setPlayOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [gameId, setGameId] = useState<string | null>(null);
  const [lookAt, setLookAt] = useState<Game | null>(null);
  const [reveal, setReveal] = useState<Game | null>(null);
  const [turn, setTurn] = useState<Game | null>(null);
  const [guessRec, setGuessRec] = useState<{ rec: Recording; segs: Seg[]; text: string } | null>(null);
  // a Zoom In take waits here while the filmer picks where the others start (x, y: the middle of what they saw)
  const [zoomTake, setZoomTake] = useState<{ rec: Recording; segs: Seg[]; url: string; x: number; y: number } | null>(null);
  const [roundKind, setRoundKind] = useState<'poker' | 'charades' | null>(null);
  const [duelKind, setDuelKind] = useState<'ttt' | 'checkers' | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  const [lineupOpen, setLineupOpen] = useState(false);
  const [quickKind, setQuickKind] = useState<'words' | 'trivia' | null>(null);
  const [faceKind, setFaceKind] = useState<'spot' | 'laugh' | 'zoom' | 'said' | null>(null);
  const spotPicks = useRef<{ pick: number; ms: number }[]>([]);
  const [turnWord, setTurnWord] = useState<string | null>(null);
  const [wordI, setWordI] = useState(0);
  const [pokerAt, setPokerAt] = useState<Game | null>(null);
  const [guessAt, setGuessAt] = useState<{ g: Game; a: CharadesAct } | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [deck, setDeck] = useState<Deck>('say');
  const [dealt, setDealt] = useState<Card[]>([]);
  const [cardI, setCardI] = useState(0);
  // ---- two states, one flag: the thread (default) or the camera, full screen ----
  // the camera is open while a turn, a take, a countdown, a tool panel or the review is on; it folds back into the
  // thread once a holler is handed to the outbox, a turn is left, or the person goes back to the chat
  const [camOpenS, setCamOpen] = useState(route[2] === 'cam' && camMode() !== 'off');
  const camBusy = !!turn || recording || countdown > 0 || !!panel || !!review;
  const camOpen = camOpenS || camBusy;
  useEffect(() => { if (camBusy) setCamOpen(true); }, [camBusy]);
  const chatRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  // the side rail always stops above whatever the bottom area is showing (tiles, a panel, the record button)
  useEffect(() => {
    const el = bottomRef.current, root = chatRef.current; if (!el || !root || typeof ResizeObserver === 'undefined') return;
    // also on the page root, so toasts can sit just above the deck
    const ro = new ResizeObserver(() => { const h = `${el.offsetHeight}px`; root.style.setProperty('--bottom-h', h); document.documentElement.style.setProperty('--bottom-h', h); placeTile(root); });
    const onResize = () => placeTile(root);
    ro.observe(el); window.addEventListener('resize', onResize);
    return () => { ro.disconnect(); window.removeEventListener('resize', onResize); document.documentElement.style.removeProperty('--bottom-h'); };
  }, []);
  useEffect(() => { if (recording) setPanel(p => (p === 'more' ? null : p)); }, [recording]);
  const [kind, setKind] = useState<LookKind>(() => lookOf(lookId(prefs.look)).kind);
  const [amts, setAmts] = useState<Record<string, number>>(() => { try { return JSON.parse(local('holler.amt', '{}')); } catch { return {}; } });
  const amt = amts[look] ?? lookOf(look).amt;
  const setAmt = (v: number) => { const n = { ...amts, [look]: v }; setAmts(n); keep('holler.amt', JSON.stringify(n)); };
  const [flash, setFlash] = useState('');
  const flashT = useRef(0);
  const prefT = useRef(0);
  const [cut, setCut] = useState<'' | 'loading' | 'ready' | 'failed'>('');
  const chooseLook = (id: LookId, show = false) => {
    setLook(id); setKind(lookOf(id).kind);
    if (show) { setFlash(lookOf(id).label); clearTimeout(flashT.current); flashT.current = window.setTimeout(() => setFlash(''), 900); }
    clearTimeout(prefT.current); prefT.current = window.setTimeout(() => void api.updateMe({ prefs: { look: id } }), 900);
  };
  const stepLook = (dir: number) => { const i = LOOKS.findIndex(l => l.id === look); chooseLook(LOOKS[(i + dir + LOOKS.length) % LOOKS.length].id, true); };

  const load = useCallback(async () => {
    try { const c = await api.chat(chatId); setChat(c); setErr(''); }
    catch (e) { setErr((e as Error).message); }
  }, [chatId]);

  useEffect(() => { void load(); }, [load]);
  // the invite sheet opens once after making a chat; drop it from the address so a reload doesn't reopen it
  useEffect(() => { if ((route[2] === 'invite' || route[2] === 'watch') && !routeInMemory) history.replaceState(null, '', `${location.pathname}#/c/${chatId}`); }, [route, chatId]);
  useEffect(() => onLive(e => { if (e.chat === chatId) void load(); }), [chatId, load]);
  useEffect(() => onReconnect(id => { if (id === chatId) void load(); }), [chatId, load]);
  // backstop in case a live ping is missed
  useEffect(() => { const i = setInterval(() => { if (!document.hidden) void load(); }, 30000); return () => clearInterval(i); }, [load]);
  useEffect(() => onPresence(() => bump(x => x + 1)), []);
  useEffect(() => onOutbox(() => bump(x => x + 1)), []);
  useEffect(() => { setStatus(chatId, 'here'); return () => setStatus(null); }, [chatId]);
  useEffect(() => { if (chat && !player) setStatus(chatId, recording ? 'recording' : 'here'); }, [recording, player, chat, chatId]);

  // ---- the camera sleeps unless it is in use (11-27 round two) ----
  // Nothing is asked for until the camera is wanted: the room's camera is open, or a feature that films you (Film my
  // reaction, Don't Laugh, the reveal) has asked for it. Not wanted: the camera closes (light off, mic still held), and
  // after a quiet spell studio.ts lets both tracks go, so the mic dot goes out. A wake before then makes no new ask.
  const [camAsks, setCamAsks] = useState(0);
  const camWanted = cam !== 'off' && (camOpen || camAsks > 0);
  const wantedRef = useRef(camWanted); wantedRef.current = camWanted;
  const camStateRef = useRef(camState); camStateRef.current = camState;
  const starting = useRef(false);
  const camWaiters = useRef<((ok: boolean) => void)[]>([]);

  // camera
  const startCam = useCallback(async () => {
    if (!canvasRef.current || starting.current) return;
    if (cam === 'off') { studio.current?.close(); setCamState('off'); return; }
    starting.current = true;
    setCamState('starting');
    try {
      if (!studio.current) studio.current = new Studio(canvasRef.current);
      const s = studio.current; s.voice = voice; s.simple = isSimple(); s.amt = amt;
      s.onCutout = st => { setCut(st); if (st === 'failed') toast('Background looks could not load here. Try again on wifi, or on a newer phone.'); };
      await s.open({ noCam: cam === 'voice' });
      // left the room while the camera was waking: put it back to sleep instead of leaving the light on
      if (studio.current !== s) { s.dispose(); releaseSoon(releaseMs()); return; }
      s.setLook(look);
      s.onLevel = v => setLevel(v);
      s.onSound = st => {
        if (st === 'lost') toast('No sound coming in. Reconnecting the mic...', undefined, 4000);
        else if (st === 'fixed') toast('Sound is back.');
        else toast('The mic is not picking up sound. Stop and try again.', undefined, 8000);
      };
      if (!s.glOk && !s.noCam && previewRef.current && !previewRef.current.contains(s.video)) { s.video.className = `raw-video ${s.facing === 'user' ? 'mirror' : ''}`; previewRef.current.appendChild(s.video); }
      // once per device: make sure effects actually record; if not, quietly use the plain camera. The camera only
      // wakes when someone is about to use it now, so the test runs before it counts as on (the record button and
      // the features that film you wait for it), never under a take that is starting
      let tested = ''; try { tested = localStorage.getItem('holler.camtest2') || ''; } catch { /* */ }
      if ((tested === '' || tested.startsWith('unsure')) && s.glOk && !s.noCam) {
        await new Promise(r => setTimeout(r, 1500));
        if (studio.current !== s) return;   // left the room meanwhile; its cleanup already put the camera away
        const ran = !!s.stream && !s.recording;   // went back to sleep first: test again next time it wakes
        const ok = ran ? await s.selfTest() : null;
        const tries = Number(tested.split(':')[1] || 0) + 1;
        // can't tell three times running: leave effects on
        const verdict = ok === true ? 'ok' : ok === false ? 'simple' : tries >= 3 ? 'ok' : `unsure:${tries}`;
        if (ran) try { localStorage.setItem('holler.camtest2', verdict); } catch { /* */ }
        if (ran && verdict === 'simple') {
          s.goSimple();
          if (previewRef.current && !previewRef.current.contains(s.video)) { s.video.className = `raw-video ${s.facing === 'user' ? 'mirror' : ''}`; previewRef.current.appendChild(s.video); }
          setLook('none'); setText(''); s.strokes = [];
          setSimple(true); bump(x => x + 1); toast('Your phone records best with Simple camera, so it is on. Change it in Settings.', undefined, 7000); }
      }
      starting.current = false;
      setCamState('on');
    } catch (e) {
      starting.current = false;
      console.warn(e); setCamState('denied');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, voice, cam]);

  const startRef = useRef(startCam); startRef.current = startCam;
  // the one place the camera wakes and sleeps
  useEffect(() => {
    if (cam === 'off' || document.hidden) return;
    if (camWanted) { cancelRelease(); if (camState === 'off') void startRef.current(); }
    else if (camState === 'on' && !studio.current?.recording) { studio.current?.close(); setCamState('off'); releaseSoon(releaseMs()); }
  }, [camWanted, camState, cam]);
  // a feature that films you asks here; the answer comes once the camera is on (true) or could not start (false)
  const askCam = useCallback((on: boolean): Promise<boolean> => {
    setCamAsks(n => Math.max(0, n + (on ? 1 : -1)));
    if (!on) return Promise.resolve(false);
    if (camStateRef.current === 'on') return Promise.resolve(true);
    if (camStateRef.current === 'denied') void startRef.current();
    return new Promise(res => { camWaiters.current.push(res); });
  }, []);
  useEffect(() => {
    if (camState !== 'on' && camState !== 'denied') return;
    const w = camWaiters.current.splice(0); w.forEach(f => f(camState === 'on'));
  }, [camState]);
  useEffect(() => {
    // the tracks are never let go while this room's camera is open or a take is on
    const unhold = holdWhile(() => !!studio.current?.stream || !!studio.current?.recording);
    const vis = () => {
      if (document.hidden) {
        // a locked phone or a switched app used to keep the clock running on a take that had stopped
        // filling (11-27: 102 s counted, 27 s in the file). Pause it instead; it waits for a tap to go on.
        const s = studio.current;
        if (s?.recording) {
          if (s.paused) return;
          if (s.pause()) { setPaused(true); awayPaused.current = true; }
          else void finishRef.current();
          return;
        }
        if (studio.current?.stream) { studio.current.close(); setCamState('off'); }
        if (camMode() !== 'off') releaseSoon(releaseMs());
      } else {
        if (awayPaused.current) {
          awayPaused.current = false;
          const s = studio.current;
          if (s?.paused) { void s.revive(); toast('Paused while you were away. Tap Resume to keep going, or send it.'); }
        }
        if (wantedRef.current && camStateRef.current === 'off') void startRef.current();
      }
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      const wasOn = !!studio.current?.stream;
      studio.current?.dispose(); studio.current = null; unhold();
      if (wasOn) releaseSoon(releaseMs());   // the quiet spell outlives the room
      camWaiters.current.splice(0).forEach(f => f(false));
    };
  }, []);

  // switching how this phone takes part restarts the camera side in the new mode
  const camFirst = useRef(true);
  useEffect(() => {
    if (camFirst.current) { camFirst.current = false; return; }
    if (cam === 'off') { studio.current?.close(); setCamState('off'); cancelRelease(); releaseMedia(); return; }
    if (wantedRef.current) void startRef.current();
  }, [cam]);
  const pickCam = (m: CamMode) => {
    setCamSheet(false);
    if (m === cam) { if (camState !== 'on') void startCam(); return; }
    if (recording) { toast('Send or discard this one first'); return; }
    setCamMode(m); setCam(m);
    toast(m === 'on' ? 'Camera on' : m === 'voice' ? "Voice only on this phone. You can still play every game that doesn't need a camera." : 'Notes and games only on this phone', undefined, 4200);
  };
  // the games that are a recording of your face need a camera; Poker Face works as a voice answer
  // (Zoom In needs one only to film: a phone without one joins as a guesser, so it is never blocked from the Play sheet)
  const needsCam = (k: Game['kind'] | 'card') => k === 'passiton' || k === 'charades' || k === 'laugh' || k === 'spot' || k === 'zoom' || (cam === 'off' && (k === 'poker' || k === 'card'));
  const camBlocked = (k: Game['kind'] | 'card') => {
    if (cam === 'on' || !needsCam(k)) return false;
    toast(cam === 'off' && (k === 'poker' || k === 'card') ? 'This one needs at least your voice.' : 'This game needs a camera.', { label: 'Change', run: () => setCamSheet(true) }, 5000);
    return true;
  };

  useEffect(() => { studio.current?.setLook(look); }, [look]);
  useEffect(() => { if (studio.current) studio.current.amt = amt; }, [amt]);
  useEffect(() => { void studio.current?.setVoice(voice); }, [voice]);
  useEffect(() => { const s = studio.current; if (s) { s.text = text.trim() ? { text, y: textY, style: textStyle, color: textColor } : null; s.markDirty(); } }, [text, textY, textStyle, textColor]);
  useEffect(() => {
    const s = studio.current; if (!s) return;
    // a Poker Face answer carries its question, so voters see what was asked
    s.card = turn?.kind === 'poker' && turn.question ? { label: 'Poker Face', text: turn.question, sub: 'True, or made up?' }
      : card ? { label: DECKS.find(d => d.id === card.deck)?.label || '', text: card.text, sub: card.sub } : null;
    s.markDirty();
  }, [card, camState, turn]);

  const polos = useMemo(() => chat?.polos || [], [chat]);
  const pend = outgoing(chatId);

  const unread = polos.filter(p => p.author !== me.id && !p.views.some(v => v.who === me.id));
  // warm the hollers you haven't watched yet, oldest first, so tapping one plays at once (they'd be downloaded on watch anyway)
  const unreadKey = unread.map(p => p.id).join(',');
  useEffect(() => {
    const paths = unread.filter(p => p.kind !== 'text' && p.path).map(p => p.path as string);
    if (paths.length) prefetch(paths);
  }, [unreadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const others = shell ? shell.members.filter(m => m.id !== me.id) : [];
  const pres = presenceOf(chatId);
  const maxSec = turn ? (turn.kind === 'poker' ? 45 : turn.kind === 'spot' ? 40 : turn.turnSec) : MAX_SEC;
  const fixedTurn = !!turn && turn.kind !== 'poker' && turn.kind !== 'spot';   // Pass It On and Charades turns send themselves at the turn length
  const games = chat?.games || [];
  const openGame = games.find(g => g.id === gameId) || null;
  const usedCards = useMemo(() => polos.map(p => p.effects?.cardId).filter((x): x is string => typeof x === 'string'), [polos]);
  const names = useMemo(() => (chat?.members || []).filter(m => m.id !== me.id).map(m => m.name.split(' ')[0]), [chat, me.id]);
  const deal = async (d: Deck, keepId?: string) => {
    let g = G; if (!g) { try { g = await loadGames(); } catch { toast('The cards would not load. Check your connection and try again.'); return; } }
    const list = g.dealOrder(d, usedCards, names.length ? names : [me.name.split(' ')[0]]);
    const i = keepId ? Math.max(0, list.findIndex(c => c.id === keepId)) : 0;
    setDeck(d); setDealt(list); setCardI(i); setCard(list[i] || null);
  };
  const nextCard = () => { if (!dealt.length) return; const i = (cardI + 1) % dealt.length; setCardI(i); setCard(dealt[i]); };
  const answerCard = (id: string) => { const d = id.split(':')[0] as Deck; void deal(d, id); setPanel(null); setCamOpen(true); toast('Same card is on. Record your answer.'); };
  const wordsKey = `holler.words.${chatId}`;
  // word: what a Zoom In clip is (typed on its game page; it rides in effects.game.word and the server keeps it secret)
  const takeTurn = (g: Game, word?: string) => {
    if (camBlocked(g.kind)) return;
    setGameId(null);
    if (g.kind === 'charades') {
      const list = G?.charadesWords(g.deck || 'mixed', usedIn(wordsKey)) || []; setWordI(0); setTurnWord(list[0] || 'Penguin');
    } else setTurnWord(g.kind === 'zoom' ? word || null : null);
    if (g.kind === 'passiton' && roleOf(g) !== 'act' && !g.looked) { setLookAt(g); return; }
    setTurn(g); setCard(null); setAudioOnly(false); setPanel(null);
  };
  const gameChanged = (g: Game) => setChat(c => (c ? { ...c, games: (c.games || []).map(x => (x.id === g.id ? g : x)) } : c));

  // ---- the game dock: every game in this chat, yours-to-move first, always in reach (they used to sit at the far
  // start of the strip, a long scroll back) ----
  const myGo = (g: Game) => (g.kind === 'passiton' ? g.status === 'playing' && g.turnPerson === me.id : owes(g, me.id));
  const dock = useMemo(() => {
    const rank = (g: Game) => (myGo(g) ? 0 : g.status === 'playing' ? 1 : 2);
    return games.filter(g => !g.hidden && (!recording || g.status === 'playing'))
      .sort((a, b) => rank(a) - rank(b) || (a.createdAt < b.createdAt ? 1 : -1));
  }, [games, recording, me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [floatGame, setFloatGame] = useState(false);
  const closeGame = () => { setGameId(null); setFloatGame(false); };
  const openDock = (g: Game) => {
    if (recording) {
      // a board or card move doesn't need the camera, so it floats over the picture and the take keeps rolling
      if (isTurns(g)) { setFloatGame(true); setGameId(g.id); }
      else toast('Send this one first, then take your go.');
      return;
    }
    setFloatGame(false);
    if (g.kind === 'passiton' && g.status !== 'playing') setReveal(g); else setGameId(g.id);
  };
  const dockLine = (g: Game) => {
    if (recording && myGo(g) && isTurns(g)) return 'Move while you talk';
    if (g.kind !== 'passiton') return chat ? tileLine(g, me, chat) : '';
    if (g.status !== 'playing') return 'Watch the reveal';
    return g.turnPerson === me.id ? 'Your turn' : `${(chat?.members.find(m => m.id === g.turnPerson)?.name || 'Someone').split(' ')[0]} is up`;
  };
  // just sent a holler and a board or card game is waiting on you: offer it while you're here
  const nudgeMove = () => {
    const g = games.find(x => x.status === 'playing' && isTurns(x) && myGo(x));
    if (g) setTimeout(() => toast(`Your move in ${TILE_NAME[g.kind]}`, { label: 'Play', run: () => { setFloatGame(false); setGameId(g.id); } }, 6000), UNDO_MS + 300);
  };

  // ---- recording ----
  // timer: count down, then record (tap again during the count to call it off)
  const startCountdown = () => {
    if (countRef.current) { clearInterval(countRef.current); countRef.current = 0; setCountdown(0); return; }
    let n = timer; setCountdown(n); pop();
    countRef.current = window.setInterval(() => {
      n -= 1;
      if (n <= 0) { clearInterval(countRef.current); countRef.current = 0; setCountdown(0); void beginRef.current(); }
      else { setCountdown(n); pop(); }
    }, 1000);
  };
  useEffect(() => () => clearInterval(countRef.current), []);

  const togglePause = () => {
    const s = studio.current; if (!s?.recording) return;
    if (s.paused) { s.wakeAudio(); if (s.resume()) { setPaused(false); recStart(); } }
    else if (s.pause()) { setPaused(true); recStop(); }
    else toast('This browser cannot pause a recording');
  };

  // the record button: tap to start and tap to send, or hold and let go to send
  const pressAt = useRef(0);
  const beginP = useRef<Promise<void> | null>(null);
  // a take that is starting or sending: taps wait, so a tap at the end of a timed turn can't start a
  // second recording that the finishing one then wipes out (that left the screen stuck on 'recording')
  const settling = useRef(false);
  const endedAt = useRef(0);
  const onRecDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || settling.current) return;
    // the 'done' tap that lands just after a take sent itself shouldn't start a new holler
    if (Date.now() - endedAt.current < 1200) return;
    if (studio.current?.hasTake) { void finish(); return; }
    // the screen says recording but the camera isn't: put the screen right instead of starting over
    if (recording) { clearInterval(tickRef.current); setRecording(false); setPaused(false); setCaption(''); return; }
    if (countRef.current || (timer && !aOnly)) { startCountdown(); return; }
    pressAt.current = Date.now();
    beginP.current = begin();
  };
  const onRecUp = async () => {
    if (!pressAt.current) return;
    const long = Date.now() - pressAt.current > 650; pressAt.current = 0;
    await beginP.current;
    if (long && studio.current?.recording && studio.current.elapsed() >= 1.5) void finish();
  };
  // the live tile in the thread: a tap opens the camera; a hold (350 ms) opens it and starts recording at once, and
  // letting go then sends by the round button's own hold rules (the same button element carries on in the camera)
  const holdT = useRef(0);
  const recDownRef = useRef(onRecDown); recDownRef.current = onRecDown;
  // a hold from a sleeping camera opens it, and records once it is on if the finger is still down
  const tileDown = useRef(false);
  const holdWait = useRef(false);
  const onTileDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* */ }
    clearTimeout(holdT.current); tileDown.current = true;
    holdT.current = window.setTimeout(() => {
      holdT.current = -1; setCamOpen(true);
      if (camStateRef.current === 'on') recDownRef.current(e); else holdWait.current = true;
    }, 350);
  };
  useEffect(() => {
    if (camState !== 'on' || !holdWait.current) return;
    holdWait.current = false;
    if (tileDown.current) recDownRef.current({ button: 0 } as React.PointerEvent);
  }, [camState]);
  const onTileUp = () => {
    if (holdT.current === -1) { holdT.current = 0; void onRecUp(); return; }
    if (holdT.current) { clearTimeout(holdT.current); holdT.current = 0; setCamOpen(true); }
  };
  useEffect(() => () => clearTimeout(holdT.current), []);
  useEffect(() => {
    if (!recording) { setHeld(false); return; }
    const t = setTimeout(() => { if (pressAt.current) setHeld(true); }, 1500);
    return () => clearTimeout(t);
  }, [recording]);

  const begin = async () => {
    const s = studio.current;
    if (!s || camState !== 'on') { void startCam(); return; }
    if (settling.current || s.recording) return;
    settling.current = true;
    try {
      // mimed game turns are meant to be silent: no sound guard, no 'mic is not picking up sound' mid-act
      await s.start(aOnly ? 'audio' : 'video', { quiet: !!turn && (turn.kind === 'charades' || turn.kind === 'zoom') });
      settling.current = false;
      recStart();
      setRecording(true); setElapsed(0);
      if (prefs.captions !== false && speechSupported() && !isIOS()) {
        const c = new Captioner(); captioner.current = c;
        c.onChange = () => setCaption((c.segs.slice(-1)[0]?.text ? '' : '') + (c.interim || c.segs.slice(-1)[0]?.text || ''));
        c.start();
      }
      liveSend(chatId, 'chat', { recording: true });
      clearInterval(tickRef.current);
      tickRef.current = window.setInterval(() => {
        const t = s.elapsed(); setElapsed(t);
        if (t >= maxSec || s.bytes >= MAX_BYTES) void finishRef.current();
      }, 200);
    } catch (e) { settling.current = false; toast('Could not start recording: ' + (e as Error).message); }
  };

  const finish = async () => {
    clearInterval(tickRef.current);
    const s = studio.current; if (!s || settling.current) return;
    if (!s.hasTake) {
      // a timed turn calls this twice (the tick and the elapsed effect); the late call from an older render lands
      // just after the take ended fine, so it is not a stuck screen
      if (Date.now() - endedAt.current < 1500) return;
      // the screen says recording but there is no take at all: put the screen right instead of sitting stuck
      if (recordingRef.current) { recStop(); setPaused(false); setRecording(false); setLevel(0); setCaption(''); toast('That take stopped before it could send. Please go again.'); }
      return;
    }
    settling.current = true;
    let rec: Recording | null = null;
    try { rec = await s.stop(); } finally { settling.current = false; endedAt.current = Date.now(); }
    recStop();
    setPaused(false);
    setRecording(false); setLevel(0); setCaption('');
    const segs = captioner.current?.stop() || []; captioner.current = null;
    if (!rec) return;
    if (rec.duration < 1) { toast('Too short. Tap once to start, tap again to send.'); return; }
    if (rec.blob.size < 1000) { toast('That one came out empty. Please try again.'); return; }
    // a dead mic (pure digital silence the whole take) never goes out without asking. Mimed game turns never get here
    // (their takes are quiet ones, so silent is never set).
    if (rec.silent) {
      const go = await ask({ title: 'No sound on this one', body: 'The mic picked up nothing at all, so this holler would play silent. Send it anyway, or toss it and record again?', yes: 'Send it silent', no: 'Toss it' });
      if (!go) { toast('Tossed. Tap to record again.'); return; }
    } else if (rec.faint) {
      // a live mic that barely heard anything (Brittin 12-14: 8 s at -67 dB went out with no word)
      const go = await ask({ title: 'Barely any sound', body: 'The mic hardly picked anything up, so this holler may be too quiet to hear. Send it anyway, or toss it and record again?', yes: 'Send it', no: 'Toss it' });
      if (!go) { toast('Tossed. Tap to record again.'); return; }
    }
    if (rec.kept) toast(`Heads up: only the first ${Math.round(rec.kept)} seconds made it into this one.`);
    // drawings are one-shot: clear them after a send (a Charades drawing used to stay on for the next holler)
    // text on the picture stays on until you remove it (Dixon's call, 11-26)
    const clearInk = () => { if (s.strokes.length) { s.strokes = []; s.markDirty(); bump(x => x + 1); } };
    if (turn) {
      clearInk();
      if (turn.kind === 'passiton' && roleOf(turn) === 'guess') { setGuessRec({ rec, segs, text: segs.map(x => x.text).join(' ').trim().slice(0, 200) }); return; }
      if (turn.kind === 'zoom') { setZoomTake({ rec, segs, url: URL.createObjectURL(rec.blob), ...seenCentre() }); return; }
      sendTurn(turn, rec, segs, null);
      return;
    }
    if (card) { rec.effects = { ...rec.effects, cardId: card.id, cardDeck: card.deck }; setCard(null); if (panel === 'card') setPanel(null); }
    if (prefs.review) { setReview({ rec, segs, url: URL.createObjectURL(rec.blob) }); }
    else {
      const key = sendRecording(chatId, me.id, rec, segs.length ? JSON.stringify(segs) : null, () => { void load(); void refresh(); });
      toast('Sending', { label: 'Undo', run: () => undo(key) }, UNDO_MS);
      nudgeMove();
      fold();
    }
    clearInk();
  };

  const beginRef = useRef(begin); beginRef.current = begin;
  const finishRef = useRef(finish); finishRef.current = finish; // the auto-stop timer always calls the latest one

  // the middle of what you could see while filming (between the top bar and the chat panel), in the video's own frame,
  // mapped through the cover crop the way ptOf does. The panel covers the bottom of the picture, so this sits above
  // the frame's true middle.
  const seenCentre = (): { x: number; y: number } => {
    const s = studio.current; const mid = { x: 0.5, y: 0.5 }; if (!s) return mid;
    const el: HTMLElement | null = s.glOk ? canvasRef.current : s.video;
    const fw = s.glOk ? canvasRef.current?.width || 0 : s.video.videoWidth, fh = s.glOk ? canvasRef.current?.height || 0 : s.video.videoHeight;
    if (!el || !fw || !fh) return mid;
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, chatRef.current?.querySelector('.chat-top')?.getBoundingClientRect().bottom ?? r.top);
    const bot = Math.min(r.bottom, bottomRef.current?.getBoundingClientRect().top ?? r.bottom);
    if (bot - top < 40) return mid;
    const k = Math.max(r.width / fw, r.height / fh), dw = fw * k, dh = fh * k;
    const x = (r.width / 2 - (r.width - dw) / 2) / dw, y = ((top + bot) / 2 - r.top - (r.height - dh) / 2) / dh;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  };

  const sendTurn = (g: Game, rec: Recording, segs: Seg[], guess: string | null, focus?: { x: number; y: number; z: number }) => {
    const picks = [...spotPicks.current]; while (picks.length < 3) picks.push({ pick: -1, ms: 10000 });
    rec.effects = { ...rec.effects, game: g.kind === 'zoom' ? { id: g.id, word: turnWord, ...(focus ? { focus } : null) } : g.kind === 'charades' ? { id: g.id, word: turnWord } : g.kind === 'spot' ? { id: g.id, picks } : guess ? { id: g.id, guess } : { id: g.id } };
    spotPicks.current = [];
    if (g.kind === 'charades' && turnWord) markUsed(wordsKey, turnWord.toLowerCase());
    // a Zoom In clip carries no captions: saying what it is out loud would give it away
    sendRecording(chatId, me.id, rec, segs.length && g.kind !== 'zoom' ? JSON.stringify(segs) : null, () => { void load(); void refresh(); });
    if (g.kind === 'poker') toast('Answer in. Voting opens once everyone has gone.');
    else if (g.kind === 'zoom') toast('Clip sent. Now guess theirs.');
    else if (g.kind === 'charades') toast('Act sent. Everyone else gets to guess.');
    else if (g.kind === 'spot') toast('Your go is in. Now watch everyone else sweat.');
    else if (g.kind === 'laugh') toast('Clip sent. Now try to keep a straight face through theirs.');
    else {
      const nextP = chat?.members.find(m => m.id === g.order[g.idx + 1]);
      toast(roleOf(g) === 'guess' ? 'Guess sent. The reveal is ready in a moment.' : `Your turn is in. ${nextP ? nextP.name.split(' ')[0] + ' is up.' : ''}`);
    }
    setTurn(null); setGuessRec(null); setTurnWord(null); setZoomTake(null);
    fold();
  };
  const anotherWord = () => {
    if (!turn) return; const list = G?.charadesWords(turn.deck || 'mixed', usedIn(wordsKey)) || [];
    const i = (wordI + 1) % Math.max(1, list.length); setWordI(i); setTurnWord(list[i] || turnWord);
  };
  // a turn records for exactly the game's turn length, then sends itself
  useEffect(() => { if (fixedTurn && turn && recording && elapsed >= turn.turnSec) void finish(); }, [turn, recording, elapsed]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelRec = () => {
    clearInterval(tickRef.current);
    studio.current?.cancel(); captioner.current?.stop(); captioner.current = null;
    setPaused(false);
    setRecording(false); setCaption(''); toast('Discarded');
  };

  // the camera folds back into the thread (a holler went to the outbox, a turn was left, or the person went back)
  const fold = () => {
    if (countRef.current) { clearInterval(countRef.current); countRef.current = 0; setCountdown(0); }
    setPanel(null); setCamOpen(false);
  };
  const backToChat = async () => {
    if (recording && !(await ask({ title: 'Still recording', body: 'Leave and throw this one away?', yes: 'Throw it away', no: 'Keep recording', danger: true }))) return;
    if (studio.current?.recording) cancelRec();
    fold();
  };

  // ---- flip (also mid-recording, and by double-tapping the picture) ----
  const flipping = useRef(false);
  const flip = async () => {
    const s = studio.current; if (!s || flipping.current || camState !== 'on') return;
    if (!s.canFlipLive) { toast('Simple camera can flip before you record, not during.'); return; }
    flipping.current = true;
    const ok = await s.flip();
    flipping.current = false;
    if (!s.glOk) s.video.className = `raw-video ${s.facing === 'user' ? 'mirror' : ''}`;
    if (!ok) toast('Could not switch cameras');
    bump(x => x + 1);
  };
  const lastTap = useRef(0);

  // ---- draw ----
  const drawing = useRef(false);
  const ptOf = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    // the canvas is object-fit: cover inside the preview, so map through the cover crop
    const cw = canvasRef.current!.width, ch = canvasRef.current!.height;
    const scale = Math.max(r.width / cw, r.height / ch);
    const dw = cw * scale, dh = ch * scale;
    const x = (e.clientX - r.left - (r.width - dw) / 2) / dw, y = (e.clientY - r.top - (r.height - dh) / 2) / dh;
    return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))] as [number, number];
  };
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  const dragCtr = useRef(false);
  const fx = !isSimple() && !aOnly;
  const onDown = (e: React.PointerEvent) => {
    const s = studio.current; if (!s) return;
    s.wake();
    // a tap on a button over the picture (On The Spot's answers, a game banner) is not a tap on the picture:
    // two quick answer taps used to count as a double tap and flip the camera mid-take
    if ((e.target as Element).closest?.('button, .spot-answers')) return;
    if (!panel && !aOnly) {
      const now = Date.now();
      if (now - lastTap.current < 320) { lastTap.current = 0; void flip(); return; }
      lastTap.current = now;
    }
    if (panel === 'draw') { drawing.current = true; (e.target as Element).setPointerCapture(e.pointerId); s.live = { color: ink, width: inkW, pts: [ptOf(e)] } as Stroke; s.markDirty(); }
    else if (panel === 'text' && text) { drawing.current = true; (e.target as Element).setPointerCapture(e.pointerId); setTextY(ptOf(e)[1]); }
    else if (fx && panel === 'looks' && lookOf(look).drag) { dragCtr.current = true; (e.target as Element).setPointerCapture(e.pointerId); s.ctr = ptOf(e); }
    else if (fx && (!panel || panel === 'looks' || panel === 'voice')) swipe.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onMove = (e: React.PointerEvent) => {
    const s = studio.current; if (!s) return;
    if (dragCtr.current) { s.ctr = ptOf(e); return; }
    if (!drawing.current) return;
    if (panel === 'draw' && s.live) { s.live.pts.push(ptOf(e)); s.markDirty(); }
    else if (panel === 'text') setTextY(Math.min(0.92, Math.max(0.08, ptOf(e)[1])));
  };
  const onUp = (e?: React.PointerEvent) => {
    const s = studio.current; drawing.current = false; dragCtr.current = false;
    const sw = swipe.current; swipe.current = null;
    if (sw && e) {
      const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4 && Date.now() - sw.t < 800) { lastTap.current = 0; stepLook(dx < 0 ? 1 : -1); }
    }
    if (s?.live) { s.strokes.push(s.live); s.live = null; s.markDirty(); bump(x => x + 1); }
  };

  // ---- upload from camera roll ----
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) { toast('That video is over 50 MB. Trim it on your phone first.'); return; }
    try {
      const isAudio = f.type.startsWith('audio');
      const meta = isAudio ? { duration: 0, w: 0, h: 0, thumb: null } : await probeFile(f);
      // a name with no dot, or an odd extension, used to leave the file path ending in "." (storage says 400)
      const raw = f.name.includes('.') ? f.name.split('.').pop() || '' : '';
      const ext = raw.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || (isAudio ? 'm4a' : 'mp4');
      const mime = f.type || (isAudio ? 'audio/mp4' : 'video/mp4');
      const blob = f.type ? f : new Blob([f], { type: mime }); // storage only takes video, audio and image types
      const key = sendRecording(chatId, me.id, { blob, mime, ext, duration: meta.duration, w: meta.w, h: meta.h, thumb: meta.thumb, kind: isAudio ? 'audio' : 'video', effects: { uploaded: true } }, null, () => { void load(); void refresh(); });
      toast('Sending your video', { label: 'Undo', run: () => undo(key) }, UNDO_MS);
      fold();
    } catch (e) { toast((e as Error).message); }
  };

  const sendMsg = async () => {
    const b = msg.trim(); if (!b) return;
    setMsg(''); setTyping(false);
    try { await sendText(chatId, b); await load(); void refresh(); } catch (e) { toast((e as Error).message); setMsg(b); }
  };

  const openPlayer = (list: Polo[], start: number) => {
    if (recording) return;
    setPlayer({ list, start });
    setStatus(chatId, 'watching');
  };
  const closePlayer = () => { setPlayer(null); setStatus(chatId, 'here'); void load(); void refresh(); };
  // came in by tapping the picture on home: go straight to the first one not watched yet
  const autoWatch = useRef(route[2] === 'watch');
  useEffect(() => {
    if (!autoWatch.current || !chat) return;
    autoWatch.current = false;
    if (unread.length) openPlayer(polos, polos.indexOf(unread[0]));
  }, [chat]); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = async () => {
    if (recording && !(await ask({ title: 'Still recording', body: 'Leave and throw this one away?', yes: 'Throw it away', no: 'Keep recording', danger: true }))) return;
    if (studio.current?.recording) cancelRec();
    go('/');
  };

  const toggle = (p: Panel) => setPanel(cur => (cur === p ? null : p));
  // the picture sits over the live tile while the thread shows
  useLayoutEffect(() => { if (!camOpen && chatRef.current) placeTile(chatRef.current); });

  // ---- the Play sheet's choices (also reached by /c/<id>/start/<kind>) ----
  type RoundKind = Exclude<Game['kind'], 'passiton'>;
  const pickCard = () => { if (camBlocked('card')) return; setPlayOpen(false); void deal(deck); setPanel('card'); };
  const pickPassItOn = () => { if (camBlocked('passiton')) return; setPlayOpen(false); setStartOpen(true); };
  const pickRound = (k: RoundKind) => { if (k !== 'lastcard' && k !== 'zoom' && k !== 'said' && k !== 'lineup' && camBlocked(k)) return; setPlayOpen(false); if (k === 'lastcard') setCardsOpen(true); else if (k === 'lineup') setLineupOpen(true); else if (k === 'ttt' || k === 'checkers') setDuelKind(k); else if (k === 'words' || k === 'trivia') setQuickKind(k); else if (k === 'spot' || k === 'laugh' || k === 'zoom' || k === 'said') setFaceKind(k); else setRoundKind(k); };

  // ---- deep links: /c/<id>/cam, /c/<id>/g/<gameId>, /c/<id>/start/<kind> (the tail leaves the address once handled) ----
  const linkDone = useRef('');
  const linkKey = route.join('/');
  const tail = route[2] === 'cam' || route[2] === 'g' || route[2] === 'start' ? route[2] : '';
  useEffect(() => { if ((tail === 'g' || tail === 'start') && !G) loadG(); }, [tail, G, loadG]);
  useEffect(() => {
    if (!tail || linkDone.current === linkKey) return;
    if (tail !== 'cam' && !(chat && G)) return;
    linkDone.current = linkKey;
    const v = route[3] || '';
    if (tail === 'cam') { if (cam !== 'off') setCamOpen(true); }
    else if (tail === 'g') { const g = (chat?.games || []).find(x => x.id === v); if (g) openDock(g); }
    else if (v === 'card') pickCard();
    else if (v === 'passiton') pickPassItOn();
    else if ((['poker', 'charades', 'ttt', 'checkers', 'words', 'trivia', 'spot', 'laugh', 'lastcard', 'zoom', 'said', 'lineup'] as string[]).includes(v)) pickRound(v as RoundKind);
    if (!routeInMemory) history.replaceState(null, '', `${location.pathname}#/c/${chatId}`);
  }, [linkKey, chat, G]); // eslint-disable-line react-hooks/exhaustive-deps
  const camLive = camState === 'on' && cam === 'on';

  if (err && !chat) return (
    <div className="center-screen"><p className="muted">{/not in this chat/.test(err) ? "You're not in this chat." : err}</p><button className="btn" onClick={() => go('/')}>Back home</button></div>
  );

  return (
    <div className={`chat ${camOpen ? 'cam-open' : 'in-thread'} ${cam !== 'off' ? 'has-tile' : ''} ${camState === 'on' ? 'cam-live' : ''} ${panel ? 'panel-open' : ''} ${recording ? 'is-rec' : ''} ${turn ? ((turn.kind === 'passiton' ? roleOf(turn) === 'act' : turn.kind === 'charades' || turn.kind === 'laugh' || turn.kind === 'zoom') ? 'g-in-turn g-acting' : 'g-in-turn') : ''}`} ref={chatRef} data-room={shell?.theme || 'ember'}>
      <div className="preview" ref={previewRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => onUp()}>
        <canvas ref={canvasRef} className={`cam ${aOnly ? 'dim' : ''}`} />
        {camState === 'denied' && cam !== 'off' && (
          <div className="cam-off">
            <Icon name={cam === 'voice' ? 'mic' : 'camera'} size={40} />
            <p>{cam === 'voice' ? 'Holler could not reach your mic.' : 'Holler could not reach your camera.'}</p>
            <button className="btn primary" onClick={() => void startCam()}>Try again</button>
            {cam === 'on' && <button className="btn" onClick={() => pickCam('voice')}>Use my voice instead</button>}
            <button className="btn" onClick={() => pickCam('off')}>Just notes and games</button>
            <p className="fine">If you said no before, allow {cam === 'voice' ? 'the mic' : 'camera and mic'} for Holler in your phone's settings.</p>
          </div>
        )}
        {(camState === 'off' || camState === 'starting') && cam !== 'off' && <div className="cam-starting">Starting the camera</div>}
        {cam === 'off' && (
          <div className="cam-off notes-mode">
            <Avatar p={me} size={96} />
            <p>Notes and games on this phone</p>
            <p className="fine">Send notes, watch everyone's hollers, and play. Turn your voice or camera on any time.</p>
            <button className="btn" onClick={() => setCamSheet(true)}>Change</button>
          </div>
        )}
        {aOnly && camState !== 'denied' && <div className="audio-mode"><Avatar p={me} size={120} /><div className="lvl" style={{ transform: `scale(${1 + level * 1.6})` }} /><p>Voice only</p></div>}
        {cam === 'voice' && camState === 'on' && !recording && !turn && <button className="cam-mode-chip" onClick={() => setCamSheet(true)}>No camera on this phone · Change</button>}
        {caption && recording && <div className="live-cap"><span>{caption}</span></div>}
        {ring && !aOnly && <div className="ring-light" />}
        {countdown > 0 && <div className="countdown" key={countdown}>{countdown}</div>}
        {recording && paused && <div className="paused-tag"><Icon name="pause" size={16} /> Paused</div>}
        {flash && <div className="look-flash" key={flash}>{flash}</div>}
        {turn && chat && G && (turn.kind === 'passiton'
          ? <G.TurnBanner game={turn} me={me} chat={chat} phrase={turn.phrase} />
          : turn.kind === 'spot' ? <G.SpotLive game={turn} studio={camLive ? studio.current : null} recording={recording} onDone={p => { spotPicks.current = p; void finish(); }} onFail={() => { if (recording) cancelRec(); }} />
          : turn.kind === 'laugh' ? <G.LaughBanner game={turn} />
          : turn.kind === 'zoom' ? <G.ZoomLive word={turnWord} recording={recording} />
          : <G.RoundBanner game={turn} word={turnWord} recording={recording} onAnother={anotherWord} />)}
        {lookOf(look).seg && cut === 'loading' && fx && <div className="cut-tag">Finding you<span className="dots"><i /><i /><i /></span></div>}
      </div>

      <header className="chat-top">
        {turn
          ? <button className="icon-btn glass" onClick={() => { if (recording) cancelRec(); setTurn(null); fold(); }} aria-label="Leave this turn for now"><Icon name="close" /></button>
          : camOpen ? <button className="icon-btn glass" onClick={() => void backToChat()} aria-label="Back to the chat"><Icon name="back" className="ic-down" /></button>
          : <button className="icon-btn glass" onClick={() => void leave()} aria-label="Back"><Icon name="back" /></button>}
        <button className="chat-title glass" onClick={() => setInfo(true)}>
          <span className="t-wrap">
            <span className="t">{shell ? chatTitle(shell, me.id) : ' '}</span>
            {(() => {   // who is here, or when the chat last moved
              const rec = others.find(o => pres[o.id] === 'recording');
              const here = others.find(o => pres[o.id]);
              const first = (o: { name: string }) => o.name.split(' ')[0];
              const lastAt = polos.length ? polos[polos.length - 1].at : '';
              const a = lastAt ? ago(lastAt) : '';
              const sub = rec ? `${first(rec)} is recording` : here ? `${first(here)} is here`
                : others.length > 1 ? others.map(first).join(', ')
                : a ? `Last holler ${/^\d+[mh]$/.test(a) ? `${a} ago` : a}` : '';
              return sub ? <span className={`t-sub ${rec ? 'rec' : here ? 'here' : ''}`}>{sub}</span> : null;
            })()}
          </span>
          <span className="who">
            {others.map(o => <Avatar key={o.id} p={o} size={28} status={pres[o.id]} />)}
            {chat && others.length === 0 && <span className="fine">Tap to invite people</span>}
          </span>
        </button>
        <button className="icon-btn glass" onClick={() => setInfo(true)} aria-label="Chat info"><Icon name="info" /></button>
      </header>

      <aside ref={railRef} className={`rail ${recording ? 'live' : ''}`}>
        {cam === 'on' && (!recording || (!aOnly && studio.current?.canFlipLive)) && <button className="rail-btn" onClick={() => void flip()} aria-label="Flip camera"><Icon name="flip" /><span>Flip</span></button>}
        {recording && studio.current?.canPause && <button className={`rail-btn ${paused ? 'set' : ''}`} onClick={togglePause} aria-label={paused ? 'Keep recording' : 'Pause'}><Icon name={paused ? 'play' : 'pause'} fill={paused ? 'currentColor' : undefined} /><span>{paused ? 'Resume' : 'Pause'}</span></button>}
        {!isSimple() && cam !== 'off' && <>
          {cam === 'on' && !(recording && aOnly) && <button className={`rail-btn ${panel === 'looks' ? 'on' : ''} ${look !== 'none' ? 'set' : ''}`} onClick={() => toggle('looks')}><Icon name="wand" /><span>Looks</span></button>}
          <button className={`rail-btn ${panel === 'voice' ? 'on' : ''} ${voice !== 'none' ? 'set' : ''}`} onClick={() => toggle('voice')}><Icon name="mic" /><span>Voice</span></button>
          {cam === 'on' && !(recording && aOnly) && <button className={`rail-btn ${panel === 'draw' ? 'on' : ''} ${studio.current?.strokes.length ? 'set' : ''}`} onClick={() => toggle('draw')}><Icon name="pen" /><span>Draw</span></button>}
          {cam === 'on' && !(recording && aOnly) && <button className={`rail-btn ${panel === 'text' ? 'on' : ''} ${text ? 'set' : ''}`} onClick={() => toggle('text')}><Icon name="text" /><span>Text</span></button>}
        </>}
        {card && <button className={`rail-btn set ${panel === 'card' ? 'on' : ''}`} onClick={() => toggle('card')}><Icon name="cards" /><span>Card</span></button>}
        {!recording && <button className={`rail-btn ${panel === 'more' ? 'on' : ''} ${panel !== 'more' && (timer || audioOnly || ring || cam !== 'on') ? 'set' : ''}`} onClick={() => toggle('more')} aria-label={panel === 'more' ? 'Fewer tools' : 'More tools'} aria-expanded={panel === 'more'}><Icon name="more" stroke={3.2} /><span>More</span></button>}
        {recording && !aOnly && <button className={`rail-btn ${ring ? 'set' : ''}`} onClick={() => { const v = !ring; setRing(v); keep('holler.ring', v ? '1' : '0'); if (v && !recording) toast('Light on. Turn your screen brightness up for the most glow.'); }}><Icon name="light" /><span>Light</span></button>}
        <input ref={fileRef} type="file" accept="video/*,audio/*" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      </aside>

      <Thread chat={chat} me={me} polos={polos} pend={pend} others={others}
        recordingNow={others.filter(o => pres[o.id] === 'recording')}
        watchingNow={others.some(o => pres[o.id] === 'recording') ? null : others.find(o => pres[o.id] === 'watching') || null}
        unreadCount={unread.length} onOpen={openPlayer} onWatchNew={() => openPlayer(polos, polos.indexOf(unread[0]))} openLeaving={route[2] === 'leaving'} />

      <div className="bottom" ref={bottomRef}>
        {panel === 'looks' && (
          <div className="looks-panel">
            <div className="kind-tabs">
              {KINDS.map(k => <button key={k.id} className={`ktab ${kind === k.id ? 'on' : ''}`} onClick={() => setKind(k.id)}>{k.label}</button>)}
            </div>
            <div className="chips">
              {LOOKS.filter(l => l.kind === kind).map(l => <button key={l.id} className={`chip ${look === l.id ? 'on' : ''}`} onClick={() => chooseLook(l.id)}>{l.label}{l.voice ? <Icon name="mic" size={12} className="chip-ic" /> : null}</button>)}
            </div>
            {look !== 'none' && (
              <label className="amt-row"><span>Less</span>
                <input type="range" min={0} max={1} step={0.01} value={amt} onChange={e => setAmt(Number(e.target.value))} aria-label="Strength" />
                <span>More</span></label>
            )}
            <div className="chip-note">{lookOf(look).kind === kind && lookOf(look).drag ? 'Drag on the picture to move it.' : KINDS.find(k => k.id === kind)?.note} {recording ? '' : 'Swipe across the picture to try the next one, even while recording.'}</div>
          </div>
        )}
        {panel === 'card' && card && (
          <div className="tools g-cardtools">
            <div className="chips">
              {DECKS.map(d => <button key={d.id} className={`chip ${deck === d.id ? 'on' : ''}`} onClick={() => void deal(d.id)}>{d.label}</button>)}
              <button className="chip" onClick={nextCard}><Icon name="shuffle" size={15} /> Shuffle</button>
              <button className="chip" onClick={() => { setCard(null); setPanel(null); }}><Icon name="close" size={15} /> Take it off</button>
            </div>
            <div className="chip-note">The card is part of your video. Cards this chat has used go to the back.</div>
          </div>
        )}
        {panel === 'more' && !recording && (
          <div className="more-tools">
          <button className={`rail-btn ${cam !== 'on' ? 'set' : ''}`} onClick={() => setCamSheet(true)}><Icon name={cam === 'on' ? 'camera' : cam === 'voice' ? 'mic' : 'keyboard'} /><span>{cam === 'on' ? 'Camera' : cam === 'voice' ? 'Voice' : 'Notes'}</span></button>
          {cam === 'on' && <button className={`rail-btn ${ring ? 'set' : ''}`} onClick={() => { const v = !ring; setRing(v); keep('holler.ring', v ? '1' : '0'); if (v && !recording) toast('Light on. Turn your screen brightness up for the most glow.'); }}><Icon name="light" /><span>Light</span></button>}
          {cam !== 'off' && <button className={`rail-btn ${timer ? 'set' : ''}`} onClick={() => { const v = timer === 0 ? 3 : timer === 3 ? 10 : 0; setTimer(v); keep('holler.timer', String(v)); toast(v ? `${v} second timer: prop your phone up, tap record, step back` : 'Timer off'); }}><Icon name="timer" /><span>{timer ? `${timer}s` : 'Timer'}</span></button>}
          {cam === 'on' && <button className={`rail-btn ${audioOnly ? 'set' : ''}`} onClick={() => setAudioOnly(a => !a)}><Icon name="wave" /><span>Voice only</span></button>}
          <button className="rail-btn" onClick={() => fileRef.current?.click()}><Icon name="upload" /><span>Upload</span></button>
          </div>
        )}
        {panel === 'voice' && (
          <div className="chips">
            {VOICES.map(v => <button key={v.id} className={`chip ${voice === v.id ? 'on' : ''}`} onClick={() => { setVoice(v.id); void api.updateMe({ prefs: { voice: v.id } }); }}>{v.label}</button>)}
            <span className="chip-note">{recording ? 'Switch any time. It changes from this moment on.' : 'Your voice changes in the recording. You can switch mid-video too.'}</span>
          </div>
        )}
        {panel === 'draw' && (
          <div className="tools">
            <div className="inks">{INK.map(c => <button key={c} className={`ink ${c === ink ? 'on' : ''}`} style={{ background: c }} onClick={() => setInk(c)} aria-label={`Ink color ${INK.indexOf(c) + 1}`} aria-pressed={c === ink} />)}</div>
            <div className="row gap wrap draw-row">
              {[6, 10, 18].map(w => <button key={w} className={`wbtn ${inkW === w ? 'on' : ''}`} onClick={() => setInkW(w)} aria-label={`Brush ${w}`}><i style={{ width: w, height: w }} /></button>)}
              <button className="chip" onClick={() => { const s = studio.current; if (s) { s.strokes.pop(); s.markDirty(); bump(x => x + 1); } }}><Icon name="undo" size={16} /> Undo</button>
              <button className="chip" onClick={() => { const s = studio.current; if (s) { s.strokes = []; s.markDirty(); bump(x => x + 1); } }}>Clear</button>
              <button className="chip on done" onClick={() => setPanel(null)}>Done</button>
            </div>
            <div className="chip-note">Draw on the screen. It's part of your video, even while you record.</div>
          </div>
        )}
        {panel === 'text' && (
          <div className="tools">
            <input className="field" autoFocus maxLength={140} placeholder="Say it in words too" value={text} onChange={e => setText(e.target.value)} />
            <div className="row gap">
              {(['pill', 'bold', 'type'] as const).map(s => <button key={s} className={`chip ${textStyle === s ? 'on' : ''}`} onClick={() => setTextStyle(s)}>{s === 'pill' ? 'Label' : s === 'bold' ? 'Big' : 'Typewriter'}</button>)}
              <button className="chip on done" onClick={() => setPanel(null)}>Done</button>
            </div>
            <div className="inks">
              {INK.slice(0, 7).map(c => <button key={c} className={`ink sm ${c === textColor ? 'on' : ''}`} style={{ background: c }} onClick={() => setTextColor(c)} aria-label={`Text color ${INK.indexOf(c) + 1}`} aria-pressed={c === textColor} />)}
              {text && <button className="chip" onClick={() => setText('')}>Remove</button>}
            </div>
            <div className="chip-note">Drag on the screen to move it.</div>
          </div>
        )}

        {!panel && dock.length > 0 && (!camOpen || recording) && (
          <div className={`g-dock ${recording ? 'during-rec' : ''}`} aria-label="Games in this chat">
            {dock.map(g => {
              const mine = myGo(g);
              return (
                <button key={g.id} className={`g-chip ${mine ? 'turn' : ''} ${g.status !== 'playing' ? 'over' : ''}`} onClick={() => openDock(g)}>
                  <span className="g-chip-ic"><Icon name={GAME_ICON[g.kind]} size={18} /></span>
                  <span className="g-chip-txt"><b>{TILE_NAME[g.kind]}</b><em>{dockLine(g)}</em></span>
                  {mine && <i className="g-chip-dot" aria-label="Your go" />}
                </button>
              );
            })}
          </div>
        )}

        <div className="rec-row">
          {cam === 'off' ? <div className="side-btn ghost" /> : recording ? (
            <button className="side-btn" onClick={cancelRec} aria-label="Discard recording"><Icon name="trash" /><span className="sb-lb">Discard</span></button>
          ) : camOpen ? (turn ? <div className="side-btn ghost" />
            : <button className="side-btn" onClick={() => void backToChat()} aria-label="Back to the chat"><Icon name="back" className="ic-down" /><span className="sb-lb">Chat</span></button>
          ) : (
            <button className="side-btn" onClick={() => setTyping(true)} aria-label="Send a text"><Icon name="keyboard" /><span className="sb-lb">Note</span></button>
          )}
          {cam === 'off' ? (
            <button className="rec note-only" onClick={() => setTyping(true)} aria-label="Write a note"><Icon name="keyboard" size={30} /><span className="sb-lb">Note</span></button>
          ) : <button className={camOpen ? `rec ${recording ? 'on' : ''} ${aOnly ? 'audio' : ''} ${paused ? 'is-paused' : ''} ${countdown ? 'counting' : ''} ${camState !== 'on' && !recording ? 'waiting' : ''}` : `rec live-tile ${camState === 'on' ? 'live' : 'asleep'} ${aOnly ? 'voice' : ''} ${camState === 'denied' ? 'blocked' : ''}`}
            onPointerDown={e => (camOpen ? onRecDown(e) : onTileDown(e))}
            onPointerUp={() => { tileDown.current = false; holdWait.current = false; if (camOpen) void onRecUp(); else onTileUp(); }}
            onPointerCancel={() => { pressAt.current = 0; clearTimeout(holdT.current); holdT.current = 0; tileDown.current = false; holdWait.current = false; }} onContextMenu={e => e.preventDefault()}
            onClick={e => { if (e.detail === 0) { if (!camOpen) setCamOpen(true); else if (recording) void finish(); else void begin(); } }}
            aria-label={!camOpen ? 'Open camera' : recording ? 'Stop and send' : countdown ? 'Cancel timer' : 'Record'}>
            {camOpen ? <>
              <svg viewBox="0 0 100 100" className="rec-ring">
                <circle cx="50" cy="50" r="46" />
                {recording && <circle cx="50" cy="50" r="46" className="prog" style={{ strokeDashoffset: 289 - (289 * elapsed) / maxSec }} />}
              </svg>
              <span className="rec-core" style={recording ? { transform: `scale(${paused ? 0.55 : 0.55 + level * 0.25})` } : undefined} />
            </> : <>
              {aOnly ? <span className="lt-face"><Avatar p={me} size={44} /><Icon name="mic" size={16} /></span>
                : camState === 'denied' ? <span className="lt-face"><Icon name="camera" size={30} /></span>
                : camState !== 'on' ? <span className="lt-face"><Avatar p={me} size={44} /></span> : null}
              {camState !== 'on' && <i className="lt-dot" aria-hidden="true" />}
              <span className="sb-lb">Holler</span>
            </>}
          </button>}
          {recording ? <div className="timer">{clock(elapsed)}</div>
            : camOpen || !chat ? <div className="side-btn ghost" />
            : <button className="side-btn g-play-tile" onClick={() => { setPlayOpen(true); if (!G) loadG(); }} aria-label="Play a game"><Icon name="cards" /><span className="sb-lb">Play</span></button>}
        </div>
        {recording && <div className="rec-hint">{turn?.kind === 'zoom' ? `Stops at ${turn.turnSec} seconds` : fixedTurn && turn ? `Sends itself at ${turn.turnSec} seconds` : turn?.kind === 'spot' ? 'Tap your answers. It sends itself after the third.' : turn ? 'Tap to send your answer' : held ? 'Let go to send' : paused ? 'Paused. Tap Resume to keep going, or tap to send.' : 'Tap to send'}</div>}
        {turn && !recording && <div className="rec-hint">{turn.kind === 'poker' ? 'Tap record and give your answer' : turn.kind === 'spot' ? 'Tap record. Your first question shows right away.' : turn.kind === 'laugh' ? 'Tap record and make them laugh' : turn.kind === 'zoom' ? 'Tap record. It stops at 5 seconds.' : turn.kind === 'charades' || roleOf(turn) === 'act' ? 'Tap record and act it out' : roleOf(turn) === 'guess' ? 'Tap record and say your guess' : 'Tap record and copy it'}</div>}
        {camOpen && !turn && !recording && !countdown && cam !== 'off' && <div className="rec-hint">Tap to record. Hold to record and let go to send.</div>}
        {countdown > 0 && <div className="rec-hint">Tap to call it off</div>}
      </div>

      {review && (
        <div className="review">
          <ReviewMedia url={review.url} kind={review.rec.kind} me={me} />
          <div className="review-bar">
            <button className="btn" onClick={() => { URL.revokeObjectURL(review.url); setReview(null); }}><Icon name="undo" size={18} /> Retake</button>
            <button className="btn primary" onClick={() => {
              sendRecording(chatId, me.id, review.rec, review.segs.length ? JSON.stringify(review.segs) : null, () => { void load(); void refresh(); });
              const url = review.url; setReview(null); toast('Sending'); setTimeout(() => URL.revokeObjectURL(url), 1000);
              fold();
            }}><Icon name="send" size={18} /> Send</button>
          </div>
        </div>
      )}
      {player && chat && (
        <Player chat={chat} list={player.list} start={player.start} me={me} onClose={closePlayer} onReply={() => { closePlayer(); if (cam === 'off') setTyping(true); else setCamOpen(true); }} onChanged={() => void load()}
          studio={camLive ? studio.current : null} onCamWanted={cam === 'on' ? askCam : undefined} onAnswerCard={answerCard} />
      )}
      {chat && G && (<>
        <G.PlaySheet open={playOpen} onClose={() => setPlayOpen(false)} people={chat.members.length}
          onCard={pickCard} onPassItOn={pickPassItOn} onRound={pickRound} />
        {faceKind === 'zoom' && <G.ZoomStart open onClose={() => setFaceKind(null)} chat={chat} me={me} canFilm={cam === 'on'}
          onStarted={g => { setFaceKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {faceKind === 'said' && <G.SaidStart open onClose={() => setFaceKind(null)} chat={chat} me={me}
          onStarted={g => { setFaceKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {openGame && openGame.kind === 'zoom' && <G.ZoomPage game={openGame} chat={chat} me={me} canFilm={cam === 'on'} onClose={() => setGameId(null)}
          onFilm={(g, w) => takeTurn(g, w)} onCamera={() => setCamSheet(true)} onChanged={gameChanged} />}
        {openGame && openGame.kind === 'said' && <G.SaidPage game={openGame} chat={chat} me={me} onClose={() => setGameId(null)} onChanged={gameChanged} />}
        {faceKind === 'spot' && <G.SpotStart open onClose={() => setFaceKind(null)} chat={chat} me={me}
          onStarted={g => { setFaceKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); takeTurn(g); }} />}
        {faceKind === 'laugh' && <G.LaughStart open onClose={() => setFaceKind(null)} chat={chat} me={me}
          onStarted={g => { setFaceKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); takeTurn(g); }} />}
        {openGame && openGame.kind === 'spot' && <G.SpotPage game={openGame} chat={chat} me={me} onClose={() => setGameId(null)} onTakeTurn={takeTurn} onChanged={gameChanged} />}
        {openGame && openGame.kind === 'laugh' && <G.LaughPage game={openGame} chat={chat} me={me} studio={camLive ? studio.current : null} onCamWanted={cam === 'on' ? askCam : undefined}
          onClose={() => setGameId(null)} onTakeTurn={takeTurn} onChanged={gameChanged} />}
        <G.CardStart open={cardsOpen} onClose={() => setCardsOpen(false)} chat={chat} me={me}
          onStarted={g => { setCardsOpen(false); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />
        {openGame && openGame.kind === 'lastcard' && <G.CardPage game={openGame} chat={chat} me={me} float={floatGame} onClose={closeGame} onChanged={gameChanged}
          onRematch={g => { setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        <G.LineupStart open={lineupOpen} onClose={() => setLineupOpen(false)} chat={chat} me={me}
          onStarted={g => { setLineupOpen(false); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />
        {openGame && openGame.kind === 'lineup' && <G.LineupPage game={openGame} chat={chat} me={me} float={floatGame} onClose={closeGame} onChanged={gameChanged}
          onRematch={g => { setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {duelKind && <G.DuelStart open={!!duelKind} kind={duelKind} onClose={() => setDuelKind(null)} chat={chat} me={me}
          onStarted={g => { setDuelKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {quickKind && <G.QuickStart open={!!quickKind} kind={quickKind} onClose={() => setQuickKind(null)} chat={chat} me={me}
          onStarted={g => { setQuickKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {openGame && isDuel(openGame) && <G.DuelPage game={openGame} chat={chat} me={me} float={floatGame} onClose={closeGame} onChanged={gameChanged}
          onRematch={g => { setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); setGameId(g.id); }} />}
        {openGame && isQuick(openGame) && <G.QuickPage game={openGame} chat={chat} me={me} onClose={() => setGameId(null)} onChanged={gameChanged} />}
        {roundKind && <G.RoundStart open={!!roundKind} kind={roundKind} onClose={() => setRoundKind(null)} chat={chat} me={me}
          onStarted={g => { setRoundKind(null); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); takeTurn(g); }} />}
        <G.StartSheet open={startOpen} onClose={() => setStartOpen(false)} chat={chat} me={me}
          onStarted={g => { setStartOpen(false); setChat(c => (c ? { ...c, games: [...(c.games || []), g] } : c)); takeTurn(g); }} />
        {openGame && (openGame.kind === 'poker' || openGame.kind === 'charades') && <G.RoundPage game={openGame} chat={chat} me={me} onClose={() => setGameId(null)} onTakeTurn={takeTurn}
          onWatch={g => setPokerAt(g)} onGuess={(g, a) => setGuessAt({ g, a })} onChanged={gameChanged} />}
        {pokerAt && <G.PokerWatch game={games.find(g => g.id === pokerAt.id) || pokerAt} chat={chat} me={me} onClose={() => { setPokerAt(null); void load(); }} onChanged={gameChanged} />}
        {guessAt && <G.CharadesGuess game={guessAt.g} act={guessAt.a} chat={chat} me={me} onClose={() => { setGuessAt(null); void load(); }} onChanged={gameChanged} />}
        {openGame && openGame.kind === 'passiton' && <G.GamePage game={openGame} chat={chat} me={me} onClose={() => setGameId(null)} onTakeTurn={takeTurn}
          onReveal={g => { setGameId(null); setReveal(g); }} onChanged={gameChanged} />}
        {lookAt && <G.LookScreen game={lookAt} chat={chat} me={me} onClose={() => setLookAt(null)} onCopy={g => { setLookAt(null); gameChanged(g); setTurn(g); setCard(null); setAudioOnly(false); }} />}
        {reveal && <G.Reveal game={reveal} chat={chat} me={me} studio={camLive ? studio.current : null} onCamWanted={cam === 'on' ? askCam : undefined} onClose={() => { setReveal(null); void load(); }}
          onChanged={gameChanged} onPlayAgain={() => { setReveal(null); setStartOpen(true); }} />}
        <G.GuessSheet open={!!guessRec} initial={guessRec?.text || ''} onRetake={() => setGuessRec(null)}
          onSend={gv => { if (turn && guessRec) sendTurn(turn, guessRec.rec, guessRec.segs, gv); }} />
        {zoomTake && turn?.kind === 'zoom' && <G.ZoomPick url={zoomTake.url} x0={zoomTake.x} y0={zoomTake.y}
          onSend={f => { const t = zoomTake; URL.revokeObjectURL(t.url); sendTurn(turn, t.rec, t.segs, null, f); }}
          onRetake={() => { URL.revokeObjectURL(zoomTake.url); setZoomTake(null); }} />}
      </>)}
      {chat && <ChatInfo open={info} onClose={() => setInfo(false)} chat={chat} onChanged={() => { void load(); void refresh(); }} />}
      <CamSheet open={camSheet} onClose={() => setCamSheet(false)} cam={cam} onPick={pickCam} />
      <Sheet open={typing} onClose={() => setTyping(false)} title="Send a note" className="typed" you={tone(me.color)}>
        <textarea className="field area" autoFocus maxLength={2000} rows={4} placeholder="Type something quick" value={msg} onChange={e => setMsg(e.target.value)} />
        <button className="btn primary wide" disabled={!msg.trim()} onClick={() => void sendMsg()}><Icon name="send" size={18} /> Send</button>
      </Sheet>
    </div>
  );
}

/** How long the tracks stay held after the camera sleeps (localStorage holler.releaseMs is a test hook). */
function releaseMs() { try { return Number(localStorage.getItem('holler.releaseMs')) || 90_000; } catch { return 90_000; } }

/** Lays the camera picture over the live tile in the thread's deck (the tile is the record button in that state). */
function placeTile(root: HTMLElement) {
  const t = root.querySelector<HTMLElement>('.rec.live-tile');
  if (!t) { root.style.setProperty('--lt-w', '0px'); root.style.setProperty('--lt-h', '0px'); return; }
  const r = t.getBoundingClientRect(), o = root.getBoundingClientRect();
  root.style.setProperty('--lt-x', `${r.left - o.left}px`); root.style.setProperty('--lt-y', `${r.top - o.top}px`);
  root.style.setProperty('--lt-w', `${r.width}px`); root.style.setProperty('--lt-h', `${r.height}px`);
}

const GAME_ICON: Record<Game['kind'], string> = {
  passiton: 'chain', poker: 'facecam', charades: 'eye', spot: 'timer', laugh: 'laugh', words: 'letters', trivia: 'quiz', lastcard: 'cards', checkers: 'board', ttt: 'grid',
  zoom: 'camera', said: 'wow', lineup: 'lineup',
};

/** Camera, voice only, or notes and games: for a phone whose camera won't cooperate. Kept per device. */
function CamSheet({ open, onClose, cam, onPick }: { open: boolean; onClose: () => void; cam: CamMode; onPick: (m: CamMode) => void }) {
  const opts: { id: CamMode; icon: string; title: string; line: string }[] = [
    { id: 'on', icon: 'camera', title: 'Camera and voice', line: 'The full Holler: video hollers, looks, every game.' },
    { id: 'voice', icon: 'mic', title: 'Voice only', line: 'Holler with your voice, send notes, play board, card and quiz games, and Poker Face. No camera at all.' },
    { id: 'off', icon: 'keyboard', title: 'Notes and games', line: 'No camera and no mic. Send notes, watch hollers, and play board, card and quiz games.' },
  ];
  return (
    <Sheet open={open} onClose={onClose} title="On this phone">
      <p className="g-sub">Pick what works for this phone. You can change it any time, here or in You.</p>
      {opts.map(o => (
        <button key={o.id} className={`g-opt cam-opt ${cam === o.id ? 'on' : ''}`} onClick={() => onPick(o.id)} aria-pressed={cam === o.id}>
          <span className="g-opt-ic"><Icon name={o.icon} size={24} /></span>
          <span className="g-opt-txt"><b>{o.title}</b><span>{o.line}</span></span>
          {cam === o.id && <Icon name="check" size={20} stroke={3} />}
        </button>
      ))}
    </Sheet>
  );
}

// "Look before sending": iPhone may refuse to start it with sound outside the tap, so offer one
function ReviewMedia({ url, kind, me }: { url: string; kind: 'video' | 'audio'; me: Person }) {
  const el = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [tap, setTap] = useState(false);
  useEffect(() => { el.current?.play().then(() => setTap(false)).catch(() => setTap(true)); }, [url]);
  const play = () => { void el.current?.play().then(() => setTap(false)).catch(() => {}); };
  return (
    <>
      {kind === 'video'
        ? <video ref={el} src={url} loop playsInline className="p-video" onClick={play} />
        : <div className="p-audio" style={{ ['--c' as string]: tone(me.color) }} onClick={play}><div className="p-audio-ring"><Avatar p={me} size={140} /></div><audio ref={el} src={url} loop /></div>}
      {tap && <button className="paused tap review-tap" onClick={play}><Icon name="play" size={56} fill="currentColor" /><span>Tap to play</span></button>}
    </>
  );
}
