// The Lineup, end to end with two fake people: deal, ask, answer with a note, read a file, flip (from the file and with
// "Tap flips"), search the files, the other side's standing count, a guess, the reveal and the rematch button.
// Then ALWAYS clean up: node scripts/clean-qa.mjs (PC) or node scripts/clean-qa-remote.mjs (Neo).
// Usage: node scripts/qa-lineup.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const BASE = process.argv[2] || 'http://localhost:5188/';
const OUT = 'shots/lineup'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
const P = await Promise.all([0, 1].map(async () => (await b.newContext(phone)).newPage()));
const [A, B] = P; const N = ['A', 'B'];
const errs = [];
P.forEach((p, i) => {
  p.on('pageerror', e => errs.push(`${N[i]} pageerror: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errs.push(`${N[i]} console: ${m.text()}`); });
});
const shot = (p, name, full = false) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
const step = s => console.log('--', s);
const checks = [];
const check = (ok, what) => { checks.push([ok, what]); console.log(ok ? '  ok ' : '  FAIL', what); };
const status = p => p.textContent('.d-status').then(t => t.trim());
const waitStatus = async (p, txt) => { await p.waitForFunction(t => document.querySelector('.d-status')?.textContent?.includes(t), txt, { timeout: 20000 }); };
const pageShot = async (p, name) => { const el = p.locator('.g-page'); const h = await el.evaluate(e => e.scrollHeight); await p.setViewportSize({ width: 390, height: Math.min(h, 4000) }); await p.waitForTimeout(300); await shot(p, name); await p.setViewportSize({ width: 390, height: 844 }); };

try {
  step('two people, one chat');
  await A.goto(BASE); await A.fill('#nm', 'ZZTestAvery'); await A.click('text=Let\'s go'); await A.waitForSelector('text=Start a chat');
  await A.click('button:has-text("Start a chat")'); await A.fill('#cn', 'ZZTest Lineup'); await A.click('text=Make it');
  await A.waitForSelector('.code-big'); const code = (await A.textContent('.code-big')).trim(); await A.click('.sheet-head .icon-btn');
  await B.goto(BASE + '#/join/' + code); await B.fill('#nm', 'ZZTestBlake'); await B.click('text=Join the chat'); await B.waitForSelector('.chat-top', { timeout: 15000 });
  await A.waitForTimeout(2500);

  step('start');
  await A.click('.g-play-tile'); await A.waitForSelector('.g-opt'); await A.waitForTimeout(450);
  check(await A.locator('.g-opt:has-text("The Lineup")').count() === 1, 'The Lineup is in the Play sheet');
  await A.locator('.g-opt:has-text("The Lineup")').scrollIntoViewIfNeeded(); await shot(A, '01-play-sheet');
  await A.click('.g-opt:has-text("The Lineup")'); await A.waitForTimeout(600); await shot(A, '02-start');
  await A.click('.btn.g-go:has-text("Deal")'); await A.waitForSelector('.lu-board'); await A.waitForTimeout(900);
  check(await A.locator('.lu-card').count() === 24, '24 faces dealt');
  check(await status(A) === 'Your question', 'A asks first');
  check(await A.locator('.lu-mine').count() === 1, 'A sees her secret face');
  await shot(A, '03-A-first');
  await pageShot(A, '03b-A-first-full');

  step('A asks');
  await A.fill('.lu-qfield', 'Are they afraid of something with wings?');
  await A.click('.lu-ask .btn.g-go'); await A.waitForTimeout(1200);
  check((await status(A)).includes('turn') && !(await status(A)).startsWith('Your'), 'after asking it is B\'s turn');
  check(await A.locator('.lu-log-row').count() === 1, 'the question is in the log, waiting');

  step('B answers and asks');
  await B.waitForSelector('.g-chip.turn:has-text("The Lineup")', { timeout: 20000 });
  await B.locator('.g-chip:has-text("The Lineup")').first().click(); await B.waitForSelector('.lu-turn'); await B.waitForTimeout(800);
  check(await B.locator('.lu-q').textContent().then(t => t.includes('wings')), 'B sees A\'s question');
  check(await B.locator('.lu-ask .btn.g-go').isDisabled(), 'B must answer before asking');
  await B.click('.lu-check'); await B.waitForSelector('.lu-file .lu-facts'); await B.waitForTimeout(500);
  check(await B.locator('.lu-file .lu-tag:has-text("Your secret face")').count() === 1, 'B opens their own file to check');
  await shot(B, '04-B-own-file'); await B.keyboard.press('Escape'); await B.locator('.sheet-head .icon-btn').first().click().catch(() => {}); await B.waitForTimeout(500);
  await B.click('.lu-yes'); await B.fill('.lu-note', 'pigeons, specifically');
  await B.fill('.lu-qfield', 'Would they sing in public?');
  await shot(B, '05-B-turn');
  await B.click('.lu-ask .btn.g-go'); await B.waitForTimeout(1200);
  check(await B.locator('.lu-chip.yes').count() === 1, 'B\'s yes is in the log');

  step('A reads the answer, flips, searches');
  await waitStatus(A, 'Answer, then ask');
  check(await A.locator('.lu-answer.yes').count() === 1, 'A sees "Yes" to her question');
  check(await A.locator('.lu-answer em').textContent().then(t => t.includes('pigeons')), 'with B\'s note');
  await A.locator('.lu-card').first().click(); await A.waitForSelector('.lu-file .lu-facts'); await A.waitForTimeout(500);
  check(await A.locator('.lu-facts > div').count() === 17, 'a file has 17 parts');
  await shot(A, '06-A-file');
  await A.click('.lu-file-bar .btn:has-text("Flip down")'); await A.waitForTimeout(300);
  check(await A.locator('.lu-file-bar .btn:has-text("Stand back up")').count() === 1, 'flipped from the file');
  await A.click('.lu-file-bar .lu-next'); await A.waitForTimeout(300);
  await A.locator('.sheet-head .icon-btn').first().click().catch(() => {}); await A.waitForTimeout(500);
  await A.click('.lu-tools .chip'); await A.locator('.lu-card').nth(1).click(); await A.locator('.lu-card').nth(2).click(); await A.waitForTimeout(1500);
  check(await A.locator('.lu-card.down').count() === 3, 'three faces down');
  const word = (await A.locator('.lu-card .lu-name').nth(5).textContent()).trim();   // a name that is surely on this board
  await A.fill('.lu-find', word); await A.waitForTimeout(300);
  const hits = await A.locator('.lu-card.hit').count();
  check(hits >= 1 && (await A.locator('.lu-hits').textContent()).includes(word), `search finds "${word}" (${hits})`);
  await shot(A, '07-A-board');
  await A.fill('.lu-find', '');
  await B.waitForTimeout(2500); await B.locator('.g-back').click().catch(() => {}); await B.waitForTimeout(400);
  await B.locator('.g-chip:has-text("The Lineup")').first().click(); await B.waitForSelector('.lu-board'); await B.waitForTimeout(1200);
  check(await B.locator('.d-player').first().textContent().then(t => t.includes('21 standing')), 'B sees A has 21 standing');
  check(await B.locator('.lu-card.down').count() === 0, 'B\'s board is B\'s own');

  step('A answers and guesses');
  await A.click('.lu-no'); await A.click('.lu-ask .btn:has-text("Make a guess")'); await A.waitForTimeout(300);
  check(await A.locator('.lu-board.guessing').count() === 1, 'guess mode');
  await shot(A, '08-A-guessing');
  await A.locator('.lu-card:not(.down)').first().click(); await A.waitForSelector('.alert'); await A.waitForTimeout(400);
  await shot(A, '09-A-guess-ask');
  await A.locator('.alert .btn:has-text("Guess")').click(); await A.waitForTimeout(1500);
  const end = await status(A);
  check(/win|lose/i.test(end), `game over for A: "${end}"`);
  check(await A.locator('.lu-reveal-card').count() === 2, 'both faces revealed');
  check(await A.locator('.btn:has-text("Rematch")').count() === 1, 'rematch offered');
  await pageShot(A, '10-A-end');
  await waitStatus(B, end.includes('You win') ? 'got it' : 'guessed wrong');
  await shot(B, '11-B-end');
} catch (e) { console.log('ERROR', e.message); errs.push(e.message); await shot(A, 'zz-A-error'); await shot(B, 'zz-B-error'); }
console.log('\n' + checks.filter(c => c[0]).length + '/' + checks.length + ' checks passed');
if (errs.length) console.log('errors:\n' + errs.join('\n'));
await b.close();
