import type { GameRecord } from './sim';

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : NaN);

/** 95% Wilson interval for k out of n. */
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const w = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - w) / d, (c + w) / d];
}

export interface Summary {
  games: number;
  crewWins: number;
  reasons: Record<string, number>;
  numbers: Record<string, number>;
}

export function summarise(rs: GameRecord[]): Summary {
  const ms = rs.flatMap((r) => r.meetings);
  const reasons: Record<string, number> = {};
  for (const r of rs) reasons[`${r.winner === 'crew' ? 'crew' : r.winner === 'none' ? 'none' : 'imp'}/${r.reason}`] = (reasons[`${r.winner === 'crew' ? 'crew' : r.winner === 'none' ? 'none' : 'imp'}/${r.reason}`] ?? 0) + 1;
  const onImp = sum(ms.map((m) => m.onImp));
  const onCrew = sum(ms.map((m) => m.onCrew));
  const skipped = sum(ms.map((m) => m.skipped));
  const found = rs.flatMap((r) => r.found);
  const kills = sum(rs.map((r) => r.kills));
  return {
    games: rs.length,
    crewWins: rs.filter((r) => r.winner === 'crew').length,
    reasons,
    numbers: {
      'minutes': mean(rs.map((r) => r.minutes)),
      'tasks done %': (100 * sum(rs.map((r) => r.tasksDone))) / sum(rs.map((r) => r.tasksTotal)),
      'impostors caught %': (100 * sum(rs.map((r) => r.caught))) / sum(rs.map((r) => r.imps)),
      'crew voted out /game': mean(rs.map((r) => r.wrong)),
      'right votes % (of votes cast)': (100 * onImp) / (onImp + onCrew),
      'right votes % if guessing': 100 * (sum(ms.map((m) => m.chance * (m.onImp + m.onCrew))) / (onImp + onCrew)),
      'crew skips %': (100 * skipped) / (onImp + onCrew + skipped),
      'meetings /game': mean(rs.map((r) => r.meetings.length)),
      'chat lines /meeting': mean(ms.map((m) => m.lines)),
      'kills /game': kills / rs.length,
      'kills seen %': (100 * sum(rs.map((r) => r.seenKills))) / kills,
      'kills never reported %': (100 * found.filter((f) => f === null).length) / found.length,
      'secs to report': mean(found.filter((f): f is number => f !== null)),
      'sabotages /game': mean(rs.map((r) => r.sabotages)),
      'secs per sabotage': mean(rs.flatMap((r) => r.sabSecs)),
      'vent uses seen %': (100 * sum(rs.map((r) => r.ventsSeen))) / sum(rs.map((r) => r.vents)),
      'stuck /100 walk-min': (100 * sum(rs.map((r) => r.stuck))) / sum(rs.map((r) => r.walkMinutes)),
      'loafing /game': mean(rs.map((r) => r.loafing)),
      'turn-backs %': 100 * mean(rs.map((r) => r.jitter)),
      'errors': sum(rs.map((r) => r.errors.length)),
    },
  };
}

/** One column per match (all maps together, then each map). */
export function table(all: GameRecord[]): string {
  const maps = [...new Set(all.map((r) => r.map))];
  const matches = [...new Set(all.map((r) => `${r.crew}:${r.imp}`))];
  const cols: { head: string; s: Summary }[] = [];
  for (const m of matches) {
    const rs = all.filter((r) => `${r.crew}:${r.imp}` === m);
    if (maps.length > 1) cols.push({ head: `${m} all`, s: summarise(rs) });
    for (const map of maps) cols.push({ head: `${m} ${map}`, s: summarise(rs.filter((r) => r.map === map)) });
  }
  const pct = (k: number, n: number) => {
    const [a, b] = wilson(k, n);
    return `${((100 * k) / n).toFixed(0)}% (${(100 * a).toFixed(0)}-${(100 * b).toFixed(0)})`;
  };
  const rows: string[][] = [
    ['', ...cols.map((c) => c.head)],
    ['games', ...cols.map((c) => String(c.s.games))],
    ['crew wins', ...cols.map((c) => pct(c.s.crewWins, c.s.games))],
  ];
  for (const k of [...new Set(cols.flatMap((c) => Object.keys(c.s.reasons)))].sort()) rows.push([`  ${k}`, ...cols.map((c) => String(c.s.reasons[k] ?? 0))]);
  for (const k of Object.keys(cols[0]?.s.numbers ?? {})) rows.push([k, ...cols.map((c) => (Number.isFinite(c.s.numbers[k]) ? c.s.numbers[k].toFixed(1) : '-'))]);
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => (i ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ')).join('\n');
}
