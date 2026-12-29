/** Check that games play out exactly as in an earlier run: npx tsx tools/botsim/same.ts before.jsonl after.jsonl */
import { readFileSync } from 'node:fs';
import type { GameRecord } from './sim';

const read = (f: string) => new Map(readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as GameRecord).map((r) => [`${r.map}#${r.seed} ${r.crew}:${r.imp}`, r.trace]));
const [before, after] = [read(process.argv[2]), read(process.argv[3])];
let same = 0;
const differ: string[] = [];
for (const [k, t] of after) {
  if (!before.has(k)) continue;
  if (before.get(k) === t) same++;
  else differ.push(k);
}
console.log(`${same} games identical, ${differ.length} differ${differ.length ? `: ${differ.slice(0, 5).join(', ')}` : ''}`);
process.exit(differ.length || !same ? 1 : 0);
