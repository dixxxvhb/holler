// The 12-15 audit fixes, checked on their own rules (the app's code, loaded through the dev server):
// faint-mic call, a file that lost much of its length, the stop wait, and when an upload spot is too old.
// Run: npm run dev, then PW_CHANNEL=chrome node scripts/qa-audit-logic.mjs
import { chromium } from 'playwright';
const BASE = process.argv[2] || 'http://localhost:5188/';
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const p = await b.newPage(); await p.goto(BASE);
const r = await p.evaluate(async () => {
  const st = await import('/src/lib/studio.ts'); const ob = await import('/src/lib/outbox.ts');
  const now = 1e9;
  return [
    [st.isFaint(30, 10 ** (-67.6 / 20)), 'a 7 s take at -67 dB is faint (Brittin 12-14)'],
    [!st.isFaint(600, 10 ** (-43.5 / 20)), 'the quietest real holler in the audit (-43.5 dB) is not'],
    [!st.isFaint(8, 0.0001), 'a take under 3 s is never called faint'],
    [st.lostMuch(102, 27), '102 s counted, 27 s in the file is caught (11-27)'],
    [!st.lostMuch(60, 59.4), 'a file a hair short is fine'],
    [!st.lostMuch(60, NaN) && !st.lostMuch(60, Infinity), 'an unreadable length is ignored'],
    [st.stopWaitMs(5) === 3100 && st.stopWaitMs(300) === 9000 && st.stopWaitMs(9999) === 10000, 'stop wait grows with the take, up to 10 s'],
    [ob.reservationStale(now - 101 * 60e3, now), 'a spot reserved 101 min ago is stale'],
    [!ob.reservationStale(now - 30 * 60e3, now) && !ob.reservationStale(undefined, now), 'a fresh or unknown spot is kept'],
  ];
});
let ok = 0; for (const [pass, what] of r) { console.log(pass ? '  ok ' : '  FAIL', what); if (pass) ok++; }
console.log(`${ok}/${r.length}`);
await b.close();
if (ok !== r.length) process.exit(1);
