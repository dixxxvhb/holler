// Sending: optimistic local polo -> reserve a path -> upload thumb + media with progress -> finish.
// A short undo window before the polo is marked ready. Failed sends stay visible with Retry.
import { api, upload, uploadResumable, TUS_CHUNK, seedCache, setPrefetchGate, sb, type Polo } from './api';
import { send as liveSend } from './live';
import type { Recording } from './studio';

export type Outgoing = {
  key: string; chat: string; me: string; rec: Recording; transcript: string | null;
  polo: Polo; progress: number; error?: string; cancelled?: boolean; done?: boolean; serverId?: string;
  running?: boolean; abort?: AbortController; tus?: string | null; reservedAt?: number;
  fatal?: boolean; onSent?: (p: Polo) => void;
};

const items = new Map<string, Outgoing>();
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
export const onOutbox = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const outgoing = (chat: string) => [...items.values()].filter(o => o.chat === chat && !o.done && !o.cancelled);
export const busy = () => [...items.values()].some(o => !o.done && !o.cancelled && !o.error);
setPrefetchGate(() => [...items.values()].some(o => o.running)); // warming hollers to watch waits while one goes up

export const UNDO_MS = 3500;

// ---- unsent hollers live in IndexedDB until the server has them, so closing the app or losing
// signal mid-send never loses a recording. Resumed on the next launch.
type Saved = { key: string; chat: string; me: string; rec: Recording; transcript: string | null; serverId?: string; path?: string | null; thumb?: string | null; tus?: string | null; at: number };
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('holler-outbox', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'key' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function store(fn: (s: IDBObjectStore) => IDBRequest | void): Promise<unknown> {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const tx = d.transaction('items', 'readwrite'); const req = fn(tx.objectStore('items'));
      tx.oncomplete = () => res(req ? (req as IDBRequest).result : undefined); tx.onerror = () => rej(tx.error);
    });
  } catch { return undefined; }
}
const persist = (o: Outgoing, me: string) => store(s => { s.put({ key: o.key, chat: o.chat, me, rec: o.rec, transcript: o.transcript, serverId: o.serverId, path: o.polo.path, thumb: o.polo.thumb, tus: o.tus ?? null, at: o.reservedAt ?? Date.now() } satisfies Saved); });
const forget = (key: string) => store(s => { s.delete(key); });

/** Upload spots are only open for 2 hours after they are reserved (holler_upload_ok); after 100 minutes, start over. */
const STALE_MS = 100 * 60 * 1000;
export const reservationStale = (at: number | undefined, now = Date.now()) => !!at && now - at > STALE_MS;

let resumed = false;
export async function resumeOutbox(me: string, onSent?: (p: Polo) => void) {
  if (resumed) return; resumed = true;
  const all = ((await store(s => s.getAll())) as Saved[] | undefined) || [];
  for (const sv of all) {
    if (sv.me !== me || items.has(sv.key)) continue;
    const stale = reservationStale(sv.at); // path reservations last 2 hours
    const o = make(sv.key, sv.chat, me, sv.rec, sv.transcript);
    if (!stale && sv.serverId) { o.serverId = sv.serverId; o.polo.path = sv.path ?? null; o.polo.thumb = sv.thumb ?? null; o.tus = sv.tus ?? null; o.reservedAt = sv.at; }
    else if (sv.serverId) {
      // it may have gone out already (the app closed before it could note that): finishing again is safe and
      // hands it back, so never delete a holler that was delivered. Only one that never landed is let go.
      try {
        const fin = await api.finishPolo(sv.serverId, { duration: sv.rec.duration, w: sv.rec.w, h: sv.rec.h, transcript: sv.transcript, effects: sv.rec.effects, hasThumb: !!sv.thumb });
        void forget(sv.key); URL.revokeObjectURL(o.polo.pending!.localUrl!); if (o.polo.pending?.thumbUrl) URL.revokeObjectURL(o.polo.pending.thumbUrl);
        liveSend(sv.chat, 'polo', { id: fin.id }); onSent?.(fin);
        continue;
      } catch { void api.deletePolo(sv.serverId).catch(() => { /* a fresh spot gets reserved below; the old one is just let go */ }); }
    }
    items.set(o.key, o);
    void run(o, onSent);
  }
  emit();
}

function make(key: string, chat: string, me: string, rec: Recording, transcript: string | null): Outgoing {
  const localUrl = URL.createObjectURL(rec.blob);
  const thumbUrl = rec.thumb ? URL.createObjectURL(rec.thumb) : undefined;
  const polo: Polo = {
    id: 'local-' + key, chat, author: me, kind: rec.kind, path: null, thumb: null, mime: rec.mime, duration: rec.duration,
    w: rec.w, h: rec.h, body: null, transcript, effects: rec.effects, at: new Date().toISOString(), views: [], reactions: [], savedBy: [],
    pending: { progress: 0, localUrl, thumbUrl },
  };
  return { key, chat, me, rec, transcript, polo, progress: 0 };
}

export function sendRecording(chat: string, me: string, rec: Recording, transcript: string | null, onSent?: (p: Polo) => void) {
  const key = Math.random().toString(36).slice(2);
  const o = make(key, chat, me, rec, transcript);
  items.set(key, o); emit();
  void persist(o, me);
  void run(o, onSent);
  return key;
}

// the local copies stay up a while after sending so the strip can swap to the server's without a blank
function release(o: Outgoing, ms: number) {
  setTimeout(() => {
    const pd = o.polo.pending;
    if (pd?.localUrl) URL.revokeObjectURL(pd.localUrl);
    if (pd?.thumbUrl) URL.revokeObjectURL(pd.thumbUrl);
    items.delete(o.key);
  }, ms);
}

async function run(o: Outgoing, onSent?: (p: Polo) => void) {
  if (onSent) o.onSent = onSent; // kept, so an automatic retry still puts the sent holler in the thread
  if (o.running || o.done || o.cancelled) return; // the online event and a Retry tap can land together
  o.running = true; o.abort = new AbortController();
  o.error = undefined; o.fatal = false; emit(); void awake(true);
  const stoppedAt = Date.now();
  const signal = o.abort.signal;
  try {
    let reserved: Polo;
    // a send that sat failed (no signal, a Retry much later) still held a spot the server had closed, so every
    // Retry was refused (12-15 audit). If the file already landed, finishing hands it over; if not, start fresh.
    if (o.serverId && reservationStale(o.reservedAt)) {
      try {
        const fin = await api.finishPolo(o.serverId, { duration: o.rec.duration, w: o.rec.w, h: o.rec.h, transcript: o.transcript, effects: o.rec.effects, hasThumb: !!o.polo.thumb });
        o.done = true; emit(); void forget(o.key); release(o, 60_000);
        liveSend(o.chat, 'polo', { id: fin.id }); o.onSent?.(fin);
        return;
      } catch {
        void api.deletePolo(o.serverId).catch(() => { /* the old spot is just let go */ });
        o.serverId = undefined; o.tus = null; o.reservedAt = undefined;
      }
    }
    if (o.serverId) reserved = { ...o.polo, id: o.serverId } as Polo;
    else {
      reserved = await api.startPolo(o.chat, o.rec.kind, o.rec.ext, o.rec.mime, null);
      o.serverId = reserved.id; o.polo.path = reserved.path; o.polo.thumb = reserved.thumb; o.tus = null; o.reservedAt = Date.now();
      void persist(o, o.me);
    }
    if (o.cancelled) return cleanup(o);
    // the thumb and the file go up side by side; if either fails, the other is stopped too, so a Retry
    // never races a leftover upload of the same file
    const thumb = o.rec.thumb && o.polo.thumb ? o.rec.thumb : null;
    const total = o.rec.blob.size + (thumb?.size || 0);
    let thumbF = 0, mediaF = 0;
    const tick = () => { o.progress = (thumbF * (thumb?.size || 0) + mediaF * o.rec.blob.size) / total; o.polo.pending!.progress = o.progress; emit(); };
    const step = new AbortController();
    const stopStep = () => step.abort();
    signal.addEventListener('abort', stopStep, { once: true });
    const both = Promise.all([
      thumb ? upload(o.polo.thumb!, thumb, f => { thumbF = f; tick(); }, step.signal).then(() => { thumbF = 1; tick(); }) : Promise.resolve(),
      o.rec.blob.size > TUS_CHUNK
        ? uploadResumable(o.polo.path!, o.rec.blob, { known: o.tus, onUrl: u => { o.tus = u; void persist(o, o.me); }, onProgress: f => { mediaF = f; tick(); }, signal: step.signal })
        : upload(o.polo.path!, o.rec.blob, f => { mediaF = f; tick(); }, step.signal),
    ]);
    try { await both; }
    catch (e) { step.abort(); throw e; }
    finally { signal.removeEventListener('abort', stopStep); }
    if (o.cancelled) return cleanup(o); // undone while the file was landing: take the file back down
    void seedCache(o.polo.path!, o.rec.blob);
    const wait = UNDO_MS - (Date.now() - stoppedAt);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    if (o.cancelled) return cleanup(o);
    const fin = await api.finishPolo(o.serverId!, {
      duration: o.rec.duration, w: o.rec.w, h: o.rec.h, transcript: o.transcript, effects: o.rec.effects, hasThumb: !!o.polo.thumb,
    });
    o.done = true; emit(); void forget(o.key); release(o, 60_000);
    liveSend(o.chat, 'polo', { id: fin.id });
    o.onSent?.(fin);
  } catch (e) {
    if (o.cancelled) { void cleanup(o); return; }
    o.error = e instanceof Error ? e.message : 'Could not send';
    o.fatal = !!(e as { fatal?: boolean }).fatal; // refused for good: only a Retry tap tries again, not every wake
    emit();
  } finally { o.running = false; void awake(false); }
}

// keep the screen on while a holler is going up: a locked iPhone stops the upload
type Lock = { release: () => Promise<void> };
let lock: Lock | null = null;
let asking: Promise<void> | null = null;
async function awake(on: boolean) {
  try {
    if (asking) await asking;
    const anyRunning = [...items.values()].some(x => x.running);
    if (on && !lock && anyRunning && 'wakeLock' in navigator) {
      asking = (navigator as Navigator & { wakeLock: { request: (t: 'screen') => Promise<Lock> } }).wakeLock.request('screen').then(l => { lock = l; }).finally(() => { asking = null; });
      await asking;
    } else if (!on && !anyRunning && lock) { const l = lock; lock = null; await l.release(); }
  } catch { /* not allowed right now; the upload still resumes later */ }
}

/** A long holler is going up right now (worth asking the sender to keep Holler open). */
export const bigSending = () => [...items.values()].some(o => o.running && !o.done && !o.cancelled && !o.error && o.rec.blob.size > TUS_CHUNK);

async function cleanup(o: Outgoing) {
  const first = !o.cancelled;
  o.cancelled = true; o.abort?.abort(); emit(); void forget(o.key);
  if (first) release(o, 5000);
  if (o.serverId) {
    await api.deletePolo(o.serverId).catch(() => { /* already gone */ });
    const paths = [o.polo.path, o.polo.thumb].filter(Boolean) as string[];
    if (paths.length) await sb.storage.from('holler').remove(paths).catch(() => { /* leftovers are harmless */ });
  }
}

if (typeof window !== 'undefined') {
  const kick = () => { for (const o of items.values()) if (o.error && !o.fatal && !o.done && !o.cancelled) void run(o); };
  window.addEventListener('online', kick);
  // back on screen after the phone slept or the sender switched apps: pick unfinished sends back up,
  // and the screen lock is let go when hidden, so ask for it again
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    lock = null;
    if ([...items.values()].some(x => x.running)) { void awake(true); window.dispatchEvent(new Event('holler-wake')); }
    kick();
  });
}

export function undo(key: string) { const o = items.get(key); if (o && !o.done) void cleanup(o); }
export function retry(key: string) { const o = items.get(key); if (o) void run(o); }
export function discard(key: string) { const o = items.get(key); if (o) void cleanup(o); }

export async function sendText(chat: string, body: string) {
  const p = await api.startPolo(chat, 'text', null, null, body);
  liveSend(chat, 'polo', { id: p.id });
  return p;
}

export async function removeMine(p: Polo) {
  await api.deletePolo(p.id);
  const paths = [p.path, p.thumb].filter(Boolean) as string[];
  if (paths.length) await sb.storage.from('holler').remove(paths).catch(() => {});
  liveSend(p.chat, 'polo', { id: p.id, deleted: true });
}
