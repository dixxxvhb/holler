// Sound guard (12-01): an iPhone sent hollers whose mic fed pure digital zeros (11-30, to Brittin, 154 s of silence).
// This feeds the app a mic of exact zeros, like that dead iPhone mic, and checks:
//   1. a dead mic at the start of a take is swapped for a working one mid-take; the take sends with sound, no question
//   2. a mic that stays dead: the app says so while recording, and asks before sending; "Toss it" sends nothing
//   3. a healthy mic: no warnings, no question
// The sent file of case 1 is downloaded and checked for real sound with ffmpeg.
// Usage: PW_CHANNEL=chrome node scripts/qa-sound.mjs [baseUrl]   then ALWAYS node scripts/clean-qa.mjs
import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const camFirst = async p => { if (await p.locator('.chat.in-thread .rec.live-tile').count()) { await p.locator('.rec.live-tile').click(); await p.waitForSelector('.chat.cam-open'); }
  await p.waitForSelector('.chat.cam-live', { timeout: 15000 }).catch(() => {}); };
const BASE = process.argv[2] || 'http://localhost:5188/';
const OUT = 'shots/sound'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const checks = []; const check = (ok, w) => { checks.push(!!ok); console.log(ok ? '  ok ' : '  FAIL', w); };

// window.__zeroMics = how many of the next mic asks get a dead mic (exact zeros, like the iPhone's)
const deadMic = () => {
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__zeroMics = Number(localStorage.getItem('qa.zeroMics') || 0); window.__micAsks = 0;
  navigator.mediaDevices.getUserMedia = async c => {
    const s = await orig(c);
    if (c && c.audio) {
      window.__micAsks++;
      if (window.__zeroMics > 0) {
        window.__zeroMics--;
        const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination();   // nothing connected: exact zeros
        for (const t of s.getAudioTracks()) { s.removeTrack(t); t.stop(); }
        s.addTrack(dest.stream.getAudioTracks()[0]);
      }
    }
    return s;
  };
};

const page = async () => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera', 'microphone'] });
  await c.addInitScript(deadMic);
  const p = await c.newPage();
  p.on('pageerror', e => console.log('pageerror', e.message));
  p.rpcs = []; p.uploads = [];
  p.on('request', r => { const m = r.url().match(/rpc\/(holler_\w+)/); if (m) p.rpcs.push(m[1]); const u = r.url().match(/storage\/v1\/object\/holler\/(.+\.(mp4|webm|m4a))/); if (u) p.uploads.push(u[1]); });
  return p;
};
const toasts = p => p.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
const watchToasts = async (p, ms) => {
  const seen = new Set(); const end = Date.now() + ms;
  while (Date.now() < end) { (await toasts(p)).split(' | ').filter(Boolean).forEach(t => seen.add(t)); await p.waitForTimeout(150); }
  return [...seen].join(' | ');
};

try {
  const p = await page();
  await p.goto(BASE); await p.fill('#nm', 'ZZTestSound'); await p.click("text=Let's go");
  await p.click('button:has-text("Start a chat")'); await p.fill('#cn', 'ZZTest Sound'); await p.click('text=Make it');
  await p.waitForSelector('.code-big'); await p.click('.sheet-head .icon-btn'); await p.waitForTimeout(1500);

  // 1. dead mic when the camera opens; the guard swaps in a working one mid-take
  await p.evaluate(() => { window.__zeroMics = 1; });
  await camFirst(p); await p.waitForTimeout(800);
  const asks0 = await p.evaluate(() => window.__micAsks);
  await p.click('.rec');
  const t1 = await watchToasts(p, 5000);
  console.log('   toasts:', t1);
  check(/Reconnecting/.test(t1) && /Sound is back/.test(t1), 'dead mic noticed and fixed mid-take');
  check((await p.evaluate(() => window.__micAsks)) > asks0, 'a fresh mic was asked for');
  const n1 = p.rpcs.length;
  await camFirst(p); await p.click('.rec'); await p.waitForTimeout(800);
  check(!(await p.locator('text=No sound on this one').count()), 'no question when sound came back');
  await p.waitForTimeout(8000);
  check(p.rpcs.slice(n1).includes('holler_finish_polo'), 'the fixed take sent');
  await p.screenshot({ path: `${OUT}/1-fixed.png` });
  const path = p.uploads.at(-1);
  let maxv = null;
  if (path) {
    const r = await fetch(`https://swjqlfcqvcrnydpyjyog.supabase.co/storage/v1/object/public/holler/${path}`);
    const f = `${OUT}/fixed.${path.split('.').pop()}`; writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    const err = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-']).stderr.toString();
    maxv = (err.match(/max_volume: (-?[\d.]+|-inf) dB/) || [])[1] ?? null;
  }
  check(maxv !== null && Number(maxv) > -60, `the sent file has real sound (max ${maxv} dB; the Brittin holler was -91)`);


  // 2. a mic that stays dead the whole take
  // every mic dead from the first ask: reload so the app's held mic is a dead one and every fresh one is too
  await p.evaluate(() => localStorage.setItem('qa.zeroMics', '99')); await p.reload(); await p.waitForTimeout(2500);
  await camFirst(p); await p.click('.rec');
  const t2 = await watchToasts(p, 7500);
  console.log('   toasts:', t2);
  check(/not picking up sound/.test(t2), 'says the mic is dead while recording');
  const n2 = p.rpcs.length;
  await camFirst(p); await p.click('.rec');
  await p.waitForSelector('text=No sound on this one', { timeout: 6000 }).catch(() => {});
  check(await p.locator('text=No sound on this one').count(), 'asks before sending a silent holler');
  await p.screenshot({ path: `${OUT}/2-ask.png` });
  await p.click('button:has-text("Toss it")'); await p.waitForTimeout(4000);
  check(!p.rpcs.slice(n2).includes('holler_start_polo'), '"Toss it" sends nothing');

  // 3. healthy mic: quiet
  await p.evaluate(() => localStorage.removeItem('qa.zeroMics'));
  await p.reload(); await p.waitForTimeout(2500);
  await camFirst(p); await p.click('.rec');
  const t3 = await watchToasts(p, 3500);
  const n3 = p.rpcs.length;
  await camFirst(p); await p.click('.rec'); await p.waitForTimeout(800);
  check(!/sound|mic/i.test(t3) && !(await p.locator('text=No sound on this one').count()), 'healthy mic: no warning, no question');
  await p.waitForTimeout(7000);
  check(p.rpcs.slice(n3).includes('holler_finish_polo'), 'healthy take sent');
} catch (e) { console.log('ERROR', e.message); checks.push(false); }
console.log(checks.filter(Boolean).length + '/' + checks.length);
await b.close();
