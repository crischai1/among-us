/**
 * How good are smart crewmates' odds? For every vote, compares how likely each
 * bot thought every other player was an impostor with the truth, and shows
 * which kinds of evidence point the right way (and how strongly they should count).
 *
 *   npx tsx tools/botsim/calibrate.ts --games 20 --seed 1 --imp classic
 */
import type { MapId } from '../../shared/settings';
import type { SmartBrain } from '../../server/bots/smart/SmartBrain';
import { playGame } from './sim';
import { slot } from './slot';

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const bins = Array.from({ length: 10 }, () => ({ n: 0, sum: 0, yes: 0 }));
const kinds = new Map<string, { imp: number; crew: number; w: number }>();
const steps = [0.05, 0.3, 0.7, 0.95, 1.05, 1.5, 2, 3, 9];
const chances = steps.map(() => ({ imp: 0, crew: 0 }));
const counted = new WeakSet<object>();
const pairs = [[0, 0], [0, 0]];
let loss = 0;
let count = 0;
let base = 0;
let right = 0;
let votes = 0;
await slot();
for (let i = 0; i < Number(arg('games', '15')); i++) {
  for (const map of arg('maps', 'skeld,mira,polus').split(',') as MapId[]) {
    playGame({
      crew: 'smart', imp: arg('imp', 'classic') as 'classic', map, seed: Number(arg('seed', '1')) + i, players: Number(arg('players', '10')), idle: 0, settings: {},
      probe: (g, brains) => {
        for (const [id, b] of brains) {
          const me = g.byId.get(id)!;
          const book = (b as SmartBrain).book;
          if (!me.alive || g.isImpostor(me) || !book) continue;
          const living = g.players.filter((p) => p.alive && !p.removed && p !== me);
          const imps = living.filter((p) => g.isImpostor(p)).length;
          const v = g.meeting!.votes[id];
          if (v && v !== 'skip') {
            votes++;
            if (g.isImpostor(g.byId.get(v)!)) right++;
          }
          for (const c of book.cases) {
            if (counted.has(c)) continue;
            counted.add(c);
            for (const p of living) {
              const b = chances[steps.findIndex((s) => (c.chance.get(p.id) ?? 1) <= s)];
              if (g.isImpostor(p)) b.imp++;
              else b.crew++;
            }
          }
          // "One of these two is lying": how often is that true, against any two people?
          for (let i = 0; i < living.length; i++) {
            for (let j = i + 1; j < living.length; j++) {
              const [a, b] = [living[i], living[j]];
              const bad = g.isImpostor(a) || g.isImpostor(b);
              const said = book.judge.keys().some((k) => k.startsWith('clash:') && k.endsWith([a.id, b.id].sort().join(':')));
              pairs[bad ? 1 : 0][said ? 1 : 0]++;
            }
          }
          for (const p of living) {
            const q = Math.min(0.995, Math.max(0.005, book.p(p.id)));
            const y = g.isImpostor(p) ? 1 : 0;
            const bin = bins[Math.min(9, Math.floor(q * 10))];
            bin.n++;
            bin.sum += q;
            bin.yes += y;
            loss -= y ? Math.log(q) : Math.log(1 - q);
            const b0 = imps / living.length;
            base -= y ? Math.log(b0) : Math.log(1 - b0);
            count++;
            for (const key of book.judge.keys()) {
              if (!key.includes(p.id)) continue;
              const parts = key.split(':');
              const who = parts[0] === 'said' ? parts[4] : parts[0] === 'put' ? parts[3] : parts[parts[0] === 'saw' ? 2 : 1];
              const kind = parts[0] === 'said' ? `said ${parts[3]}` : parts[0] === 'saw' ? `saw ${parts[1]}` : parts[0];
              if (who !== p.id) continue;
              const k = kinds.get(kind) ?? { imp: 0, crew: 0, w: 0 };
              kinds.set(kind, k);
              if (y) k.imp++;
              else k.crew++;
            }
          }
        }
      },
    });
  }
}
console.log(`log loss ${(loss / count).toFixed(4)} (knowing only the numbers: ${(base / count).toFixed(4)}), ${count} guesses; ${right}/${votes} votes right (${((100 * right) / votes).toFixed(0)}%)`);
console.log('said      happened   n');
for (const b of bins) if (b.n) console.log(`${((100 * b.sum) / b.n).toFixed(0).padStart(3)}%  ->  ${((100 * b.yes) / b.n).toFixed(0).padStart(3)}%   ${b.n}`);
const [ti, tc] = [bins.reduce((s, b) => s + b.yes, 0), bins.reduce((s, b) => s + b.n - b.yes, 0)];
const [ci, cc] = [chances.reduce((s, b) => s + b.imp, 0), chances.reduce((s, b) => s + b.crew, 0)];
console.log('chance of having done it (from who was seen where): impostors against crewmates');
chances.forEach((b, i) => console.log(`up to ${String(steps[i]).padEnd(5)} ${(((b.imp + 0.5) / ci) / ((b.crew + 0.5) / cc)).toFixed(2).padStart(6)}   (${b.imp} impostors, ${b.crew} crew)`));
console.log('evidence against (or for) someone: how many times likelier for an impostor than for a crewmate');
for (const [k, v] of [...kinds].sort()) console.log(`${k.padEnd(16)} ${(((v.imp + 0.5) / ti) / ((v.crew + 0.5) / tc)).toFixed(2).padStart(6)}   (${v.imp} impostors, ${v.crew} crew)`);
const clash = pairs.map(([no, yes]) => (yes + 0.5) / (no + yes + 1));
console.log(`stories that clash: ${pairs[1][1]} with an impostor in it, ${pairs[0][1]} without; two honest ones clash ${(clash[0] / clash[1]).toFixed(2)} times as often`);
