// Checks the Trivia bank: node scripts/quiz-check.mjs [file ...]  (default: every src/games/content/quiz*.ts)
// Unique ids (format the server accepts), known category, four different options, answer 0-3, difficulty 1-3,
// no repeated question text, lengths that fit the 15 s screen, and the spread of answers/difficulty per file.
import ts from 'typescript';
import { readFileSync, readdirSync } from 'fs';
const dir = 'src/games/content/';
const files = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(dir).filter(f => /^quiz.*\.ts$/.test(f)).map(f => dir + f);
const all = []; let bad = 0;
const CATS = ['movies','disney','broadway','dance','pop','tv','florida','food','animals','science','geography','history','sports','words','random'];
for (const f of [...new Set([dir + 'quiz.ts', ...files])]) {
  let src = readFileSync(f, 'utf8').replace(/^import .*$/gm, '');
  if (f.endsWith('/quiz.ts')) src = 'export ' + src.slice(src.indexOf('const BASE'), src.indexOf('export const QUESTIONS'));
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = await import('data:text/javascript,' + encodeURIComponent(js));
  const qs = Object.values(mod).find(Array.isArray) || [];
  const ans = [0,0,0,0], dif = {1:0,2:0,3:0};
  for (const q of qs) {
    const err = [];
    if (!/^[a-z]{2,12}-[0-9]{1,3}$/.test(q.id)) err.push('id format');
    if (!CATS.includes(q.cat)) err.push('cat');
    if (!q.id.startsWith(q.cat + '-')) err.push('id prefix');
    if (!Array.isArray(q.options) || q.options.length !== 4 || new Set(q.options.map(o => o.toLowerCase().trim())).size !== 4) err.push('options');
    if (![0,1,2,3].includes(q.answer)) err.push('answer');
    if (![1,2,3].includes(q.difficulty)) err.push('difficulty');
    if (q.q.length > 150) err.push(`question ${q.q.length} chars`);
    if (q.options?.some(o => o.length > 48)) err.push('option over 48 chars');
    if (err.length) { bad++; console.log(`${f} ${q.id}: ${err.join(', ')}`); }
    ans[q.answer]++; dif[q.difficulty]++;
    all.push({ ...q, f });
  }
  console.log(`${f}: ${qs.length} questions, answers ${ans.join('/')}, difficulty ${dif[1]}/${dif[2]}/${dif[3]}`);
}
const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const ids = new Map(), texts = new Map();
for (const q of all) {
  if (ids.has(q.id)) { bad++; console.log(`duplicate id ${q.id} (${ids.get(q.id)} and ${q.f})`); } ids.set(q.id, q.f);
  const t = norm(q.q); if (texts.has(t)) { bad++; console.log(`duplicate question: ${q.id} = ${texts.get(t)}`); } texts.set(t, q.id);
}
// same right answer asked twice in one category is usually the same fact twice: list for a human look
const byAns = new Map();
for (const q of all) { const k = q.cat + '|' + norm(q.options[q.answer]); byAns.set(k, [...(byAns.get(k) || []), q.id]); }
const same = [...byAns.entries()].filter(([, v]) => v.length > 1);
if (same.length) console.log('same answer twice in a category (check they ask different things):\n  ' + same.map(([k, v]) => `${k.split('|')[1]}: ${v.join(', ')}`).join('\n  '));
// the same right answer in two categories can be one fact asked twice (dance vs broadway, florida vs disney)
const cross = new Map();
for (const q of all) { const k = norm(q.options[q.answer]); if (k.length < 4 || /^[0-9 ]+$/.test(k)) continue; cross.set(k, [...(cross.get(k) || []), q]); }
const xs = [...cross.entries()].filter(([, v]) => new Set(v.map(q => q.cat)).size > 1);
if (xs.length) console.log('same answer across categories (check they ask different things):\n' + xs.map(([k, v]) => `  ${k}:\n` + v.map(q => `     ${q.id}: ${q.q}`).join('\n')).join('\n'));
console.log(`${all.length} total, ${bad} problems`);
process.exit(bad ? 1 : 0);
