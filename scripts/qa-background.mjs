// Leaving Holler for Maps or Messages (12-19). Two fake people.
//  Watching: the sound plays from a hidden <audio> and the picture plays silent and follows it; with the page hidden
//  (and the video paused, as an iPhone does) the sound keeps going and moves on to the next holler; back on screen the
//  picture catches up. If the phone paused the sound too, it keeps going on return (unless you paused it). Lock screen buttons (Media Session) name who is talking and skip.
//  Recording: leaving mid-take pauses it; the picture's WebGL context is lost meanwhile (an iPhone can do that);
//  back on screen and Resume, the take records a live picture again and sends.
// Usage: PW_CHANNEL=chrome node scripts/qa-background.mjs [baseUrl]   then: node scripts/clean-qa-remote.mjs
import { chromium } from 'playwright';
const BASE = process.argv[2] || 'http://localhost:5188/';
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
{ const nc = b.newContext.bind(b); b.newContext = async (...a) => { const c = await nc(...a); await c.addInitScript(() => {
  try { localStorage.setItem('holler.releaseMs', '300'); localStorage.setItem('holler.camtest2', 'ok'); } catch { /* */ }
  // a page we can hide: document.hidden follows window.__hid
  window.__hid = false;
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get() { return !!window.__hid; } });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get() { return window.__hid ? 'hidden' : 'visible'; } });
  // catch the lock screen handlers
  window.__ms = {};
  if (navigator.mediaSession) { const real = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (a, f) => { window.__ms[a] = f; try { real(a, f); } catch { /* */ } }; }
}); return c; }; }
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera', 'microphone'] };
const A = await (await b.newContext(phone)).newPage();
const B = await (await b.newContext(phone)).newPage();
const errs = [];
for (const [n, p] of [['A', A], ['B', B]]) p.on('pageerror', e => errs.push(`${n}: ${e.message}`));
A.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log('A console:', m.text().slice(0, 200)); });
const checks = [];
const ok = (name, pass, detail = '') => { checks.push([name, !!pass]); console.log(pass ? 'PASS' : 'FAIL', name, detail); };
const hide = (p, on) => p.evaluate(on => { window.__hid = on; document.dispatchEvent(new Event('visibilitychange')); }, on);
const tiles = p => p.locator('.thread .tile:not(.pending)').count();
const waitTiles = async (p, n) => { for (let i = 0; i < 80; i++) { if (await tiles(p) >= n) return true; await p.waitForTimeout(500); } return false; };
const camFirst = async p => { if (await p.locator('.chat.in-thread .rec.live-tile').count()) { await p.locator('.rec.live-tile').click(); await p.waitForSelector('.chat.cam-open'); }
  await p.waitForSelector('.chat.cam-live', { timeout: 15000 }).catch(() => {}); };

await A.goto(BASE); await A.fill('#nm', 'Avery QA'); await A.click("text=Let's go");
await A.click('button:has-text("Start a chat")'); await A.fill('#cn', 'QA Crew'); await A.click('text=Make it');
await A.waitForSelector('.code-big'); const code = (await A.textContent('.code-big')).trim(); await A.click('.sheet-head .icon-btn');
await B.goto(BASE + '#/join/' + code); await B.fill('#nm', 'Blake QA'); await B.click('text=Join the chat');
await B.waitForSelector('.chat-top', { timeout: 15000 });
await B.click('.chat-top .icon-btn'); await B.waitForSelector('.chat-card');

// ---- recording: leave mid-take, lose the picture, come back, resume, send ----
await A.waitForTimeout(1500);
await camFirst(A); await A.waitForTimeout(800);
const pix = () => A.evaluate(() => { const c = document.querySelector('canvas.cam'); const t = document.createElement('canvas'); t.width = 24; t.height = 24;
  const g = t.getContext('2d'); g.drawImage(c, 0, 0, 24, 24); return Array.from(g.getImageData(0, 0, 24, 24).data).join(','); });
const p0 = await pix(); console.log('before leaving', p0.slice(0, 40));
await A.click('.rec'); await A.waitForTimeout(1500);
await hide(A, true); await A.waitForTimeout(300);
ok('leaving pauses the take', await A.locator('.paused-tag').count());
await A.evaluate(() => { const c = document.querySelector('canvas.cam'); window.__lose = c.getContext('webgl').getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
await A.waitForTimeout(800);
await hide(A, false); await A.waitForTimeout(300);
await A.evaluate(() => window.__lose.restoreContext());
await A.waitForTimeout(1500);
await camFirst(A); await A.click('.rail-btn:has-text("Resume")'); await A.waitForTimeout(1500);
// the picture is live again: two looks at the canvas a moment apart differ (the fake camera moves)
const p1 = await pix(); await A.waitForTimeout(700); const p2 = await pix();
ok("picture is live after coming back", p1 !== p2 && !/^(0,0,0,(0|255),?)+$/.test(p1), p1.slice(0,60) + " | " + p2.slice(0,60) + " lost=" + await A.evaluate(() => document.querySelector("canvas.cam").getContext("webgl").isContextLost()));
await A.click('.rec');
ok('the resumed take sends', await waitTiles(A, 1));

// ---- two more hollers to watch in a row ----
for (let i = 2; i <= 3; i++) {
  await A.waitForTimeout(2500); await camFirst(A);
  await A.click('.rec'); await A.waitForTimeout(i === 3 ? 9000 : 2600); await camFirst(A); await A.click('.rec');
  await waitTiles(A, i);
}
await A.waitForTimeout(2500);

// ---- watching ----
await B.click('.chat-card'); await B.waitForTimeout(1500);
await B.click('.new-pill', { force: true });
await B.waitForFunction(() => { const a = document.querySelector('.player audio'); return a && a.currentTime > 0.3 && !a.paused; }, null, { timeout: 20000 }).catch(() => {});
const st = () => B.evaluate(() => { const a = document.querySelector('.player audio'), v = document.querySelector('.player video');
  return { a: a ? { t: a.currentTime, paused: a.paused, muted: a.muted, src: !!a.getAttribute('src') } : null, v: v ? { t: v.currentTime, paused: v.paused, muted: v.muted } : null,
    idx: [...document.querySelectorAll('.bars i b')].findIndex(e => e.style.width !== '100%'), title: navigator.mediaSession?.metadata?.title }; });
let s = await st();
ok('sound plays from the audio element', s.a && s.a.src && !s.a.paused && !s.a.muted, JSON.stringify(s));
ok('picture is silent', s.v && s.v.muted);
ok('picture follows the sound', s.v && Math.abs(s.v.t - s.a.t) < 0.5, `${s.v?.t} vs ${s.a?.t}`);
ok('lock screen names who is talking', s.title === 'Avery QA', s.title);
const idx0 = s.idx;
// leave for Maps: the page hides and the phone pauses the video
await hide(B, true); await B.evaluate(() => document.querySelector('.player video')?.pause());
const t0 = (await st()).a.t; await B.waitForTimeout(1200);
s = await st();
ok('sound keeps going while away', s.a && !s.a.paused && s.a.t > t0 + 0.6, `${t0} -> ${s.a?.t}`);
// it moves on to the next one by itself while away
await B.waitForFunction(i => [...document.querySelectorAll('.bars i b')].findIndex(e => e.style.width !== '100%') > i, idx0, { timeout: 15000 }).catch(() => {});
await B.waitForTimeout(800);
s = await st();
ok('next holler plays while away', s.idx > idx0 && s.a && !s.a.paused, JSON.stringify(s));
// back on screen: the picture catches up
await hide(B, false); await B.waitForTimeout(700);
s = await st();
ok('picture catches up on return', s.v && !s.v.paused && Math.abs(s.v.t - s.a.t) < 0.5, JSON.stringify(s));
// leave again, and this time the phone pauses the sound too (it does when Holler is closed to the Home Screen):
// back on screen it keeps going by itself (12-19: it stayed paused until a tap)
await hide(B, true); await B.evaluate(() => { for (const m of document.querySelectorAll('.player audio, .player video')) m.pause(); });
await B.waitForTimeout(500);
s = await st(); ok('stays paused while away', s.a && s.a.paused, JSON.stringify(s));
await hide(B, false); await B.waitForTimeout(900);
s = await st(); ok('keeps going when you open it back up', s.a && !s.a.paused && s.v && !s.v.paused && !(await B.locator('.player .paused').count()), JSON.stringify(s));
// lock screen buttons
await B.evaluate(() => window.__ms.pause?.()); await B.waitForTimeout(400);
s = await st(); ok('lock screen pause', s.a.paused && s.v.paused);
// a pause you chose stays paused when you leave and come back
await hide(B, true); await B.waitForTimeout(300); await hide(B, false); await B.waitForTimeout(900);
s = await st(); ok('your own pause stays paused on return', s.a.paused && s.v.paused, JSON.stringify(s));
await B.evaluate(() => window.__ms.play?.()); await B.waitForTimeout(600);
s = await st(); ok('lock screen play', !s.a.paused);
const before = s.idx;
await B.evaluate(() => window.__ms.nexttrack?.()); await B.waitForTimeout(1200);
s = await st(); ok('lock screen next', s.idx > before || !(await B.locator('.player').count()), JSON.stringify(s));

ok('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
const failed = checks.filter(c => !c[1]).length;
console.log(`${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);
