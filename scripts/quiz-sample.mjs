// Print a random sample of Trivia questions with their answers, for a human fact check.
// node scripts/quiz-sample.mjs <file.ts> [count]
import ts from 'typescript';
import { readFileSync } from 'fs';
const [f, n = '30'] = process.argv.slice(2);
const js = ts.transpileModule(readFileSync(f, 'utf8').replace(/^import .*$/gm, ''), { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const qs = Object.values(await import('data:text/javascript,' + encodeURIComponent(js))).find(a => Array.isArray(a) && a[0]?.q);
for (const q of [...qs].sort(() => Math.random() - 0.5).slice(0, +n))
  console.log(`${q.id} [${q.difficulty}] ${q.q} -> ${q.options[q.answer]}   (others: ${q.options.filter((_, k) => k !== q.answer).join(', ')})`);
