/**
 * Play many games between bots and print a summary.
 *
 *   npx tsx tools/botsim/run.ts --games 50 --maps skeld,mira,polus --match classic:classic,smart:classic
 *   npx tsx tools/botsim/run.ts --games 1 --maps skeld --match smart:smart --story
 *
 * A match is crew:impostors. The same seeds are used for every match. --jobs
 * is the number of processes to use. No more than 2 ever play at once on one
 * machine, however many of these are running: the rest wait their turn.
 */
import { fork } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BotLevel, GameSettings, MapId } from '../../shared/settings';
import { playGame, type GameRecord, type SimOptions } from './sim';
import { table } from './stats';

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const has = (name: string) => process.argv.includes(`--${name}`);

function jobs(): SimOptions[] {
  const games = Number(arg('games', '20'));
  const seed = Number(arg('seed', '1'));
  const settings = JSON.parse(arg('settings', '{}')) as Partial<GameSettings>;
  const out: SimOptions[] = [];
  for (let i = 0; i < games; i++) {
    for (const map of arg('maps', 'skeld,mira,polus').split(',') as MapId[]) {
      for (const m of arg('match', 'classic:classic').split(',')) {
        const [crew, imp] = m.split(':') as BotLevel[];
        out.push({ crew, imp, map, seed: seed + i, players: Number(arg('players', '10')), idle: Number(arg('idle', '0')), settings, story: has('story') });
      }
    }
  }
  return out;
}

const SLOTS = [0, 1].map((i) => join(tmpdir(), `botsim-slot-${i}`));

/** Wait for one of the machine's two places. Returns the function that gives it back. */
async function slot(): Promise<() => void> {
  for (;;) {
    for (const dir of SLOTS) {
      try {
        mkdirSync(dir);
        writeFileSync(join(dir, 'pid'), String(process.pid));
        const free = () => rmSync(dir, { recursive: true, force: true });
        process.on('exit', free);
        return () => {
          process.off('exit', free);
          free();
        };
      } catch {
        // Taken. Unless whoever took it is gone.
        try {
          process.kill(Number(readFileSync(join(dir, 'pid'), 'utf8')), 0);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(dir, { recursive: true, force: true });
        }
      }
    }
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 300));
  }
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => process.exit(1));

if (process.send) {
  process.on('message', (o: SimOptions | null) => {
    if (!o) process.exit(0);
    process.send!(playGame(o));
  });
} else {
  const todo = jobs();
  const file = arg('out', '');
  if (file) writeFileSync(file, '');
  const done: GameRecord[] = [];
  const started = Date.now();
  const finish = (r: GameRecord) => {
    done.push(r);
    if (r.story) console.log(`\n=== ${r.map} #${r.seed} crew ${r.crew}, impostors ${r.imp}\n${r.story.join('\n')}`);
    if (file) appendFileSync(file, `${JSON.stringify({ ...r, story: undefined })}\n`);
  };
  const n = Math.min(Number(arg('jobs', '2')), 2, todo.length);
  if (n <= 1) {
    const free = await slot();
    todo.forEach((o) => finish(playGame(o)));
    free();
  } else {
    await Promise.all(
      Array.from({ length: n }, () => slot().then((free) => new Promise<void>((resolve, reject) => {
        const c = fork(fileURLToPath(import.meta.url), { execArgv: process.execArgv });
        const next = () => {
          const o = todo.shift();
          c.send((o ?? null) as never);
        };
        c.on('message', (r) => {
          finish(r as GameRecord);
          next();
        });
        c.on('exit', (code) => {
          free();
          if (code) reject(new Error(`worker exited with ${code}`));
          else resolve();
        });
        next();
      }))),
    );
  }
  console.log(table(done));
  console.error(`${done.length} games in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
