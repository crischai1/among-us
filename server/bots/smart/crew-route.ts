import { dist } from '../../../shared/geom';
import { TASK_DEFS } from '../../../shared/rules/tasks';
import type { StationDef } from '../../../shared/map/types';
import type { TaskView } from '../../../shared/types';
import type { BotWorld } from '../world';

/** About how long a panel takes on top of its minimum, looking up afterwards included. */
const PANEL_MS = 4800;
/** Walk to somewhere we don't know yet (the next wires could be anywhere). */
const UNKNOWN = 900;
/** Orders kept at every step of the search. */
const WIDTH = 48;

interface Leg {
  /** Null: we'll only find out when we get there. */
  station: StationDef | null;
  ms: number;
  /** Wait after the step before this one (Run Diagnostics). */
  wait: number;
}

interface Plan {
  at: StationDef | null;
  t: number;
  step: number[];
  ready: number[];
  first: number;
}

/** What's left of a task, as far as someone who knows the map can tell from the task list. */
function legs(w: BotWorld, t: TaskView): Leg[] {
  const def = TASK_DEFS[t.type];
  const recipe = w.map.def.tasks.find((r) => r.type === t.type);
  const out: Leg[] = [];
  for (let k = t.step; k < t.steps; k++) {
    let id: string | null = k === t.step ? t.stationId : null;
    if (!id) {
      const pool = recipe?.steps[k] ?? [];
      // "Divert Power to Shields" says where it goes.
      id = pool.length === 1 ? pool[0] : t.type === 'divert' ? pool.find((s) => w.map.stations.get(s)?.room === t.params.target) ?? null : null;
    }
    out.push({ station: id ? w.map.stations.get(id) ?? null : null, ms: (def.minMs[k] ?? 0) + PANEL_MS, wait: k > t.step ? def.waitMs?.[k] ?? 0 : 0 });
  }
  return out;
}

/** The walk between two places: straight through the walls for ghosts. */
export function walkTo(w: BotWorld, x: number, y: number, st: StationDef): number {
  return w.alive ? w.toStation(x, y, st.id) : dist(x, y, st.x, st.y);
}

/**
 * Which task to do next, so that everything on the list is done soonest:
 * tries the orders that look best so far, step by step, with the waits in
 * between. `bias` adds ms to starting with a task (going there is a bad idea).
 */
export function nextTask(w: BotWorld, todo: readonly TaskView[], now: number, bias: (t: TaskView, st: StationDef) => number): { task: TaskView; startAt: number } | null {
  const lists = todo.map((t) => legs(w, t));
  const speed = w.speed / 1000;
  const walks = new Map<string, number>();
  const walk = (a: StationDef | null, b: StationDef | null) => {
    if (!a || !b) return UNKNOWN / speed;
    const key = `${a.id}|${b.id}`;
    let d = walks.get(key);
    if (d === undefined) walks.set(key, (d = walkTo(w, a.x, a.y, b) / speed));
    return d;
  };
  const start: Plan = { at: null, t: now, step: todo.map(() => 0), ready: todo.map((t) => Number(t.params.readyAt ?? 0)), first: -1 };
  let beam: Plan[] = [start];
  const total = lists.reduce((n, l) => n + l.length, 0);
  let begin = new Map<number, number>();
  for (let depth = 0; depth < total; depth++) {
    const next: Plan[] = [];
    for (const p of beam) {
      lists.forEach((l, i) => {
        const leg = l[p.step[i]];
        if (!leg) return;
        const go = depth ? walk(p.at, leg.station) : leg.station ? walkTo(w, w.x, w.y, leg.station) / speed + bias(todo[i], leg.station) : UNKNOWN / speed;
        const from = Math.max(p.t + go, p.ready[i]);
        if (!depth) begin.set(i, from);
        const t = from + leg.ms;
        const step = p.step.slice();
        step[i]++;
        const ready = p.ready.slice();
        const after = l[step[i]];
        if (after) ready[i] = t + after.wait;
        next.push({ at: leg.station, t, step, ready, first: depth ? p.first : i });
      });
    }
    next.sort((a, b) => a.t - b.t);
    beam = next.slice(0, WIDTH);
  }
  const best = beam[0];
  return best && best.first >= 0 ? { task: todo[best.first], startAt: begin.get(best.first)! } : null;
}
