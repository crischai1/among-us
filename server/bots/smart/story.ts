import { USE_RANGE } from '../../../shared/constants';
import { dist } from '../../../shared/geom';
import { stationDistance } from '../../../shared/map/build';
import type { StationDef } from '../../../shared/map/types';
import type { Rng } from '../../../shared/rng';
import { TASK_DEFS } from '../../../shared/rules/tasks';
import type { TaskType } from '../../../shared/types';
import type { BotWorld } from '../world';
import type { Fix, Glimpse, SmartMemory } from './memory';

/** Where a bot says it was. Ids, not names. */
export interface Account {
  /** Where it was when the meeting was called (or when it happened). */
  room: string;
  /** Task name (as in TASK_DEFS) it says it was doing there, if any. */
  task: string | null;
  /** Someone who'd back it up. */
  with: string | null;
  /** The stop before that. */
  before: string | null;
  /** Someone it passed, and where. */
  saw: { who: string; room: string } | null;
}

/** What other people have said out loud about where they and others were. */
export interface Placed {
  by: string;
  who: string;
  room: string;
}

/** Standing this close together counts as company. */
const NEAR = 280;
/** Shorter than this is walking through, not a stop. */
const STOP_MS = 2500;
/** Nobody tells the story of longer ago than this. */
const STORY_MS = 75_000;
/** What someone saw of us before this is forgotten or no use to them. */
const WITNESS_MS = 30_000;

/** One stretch of our own walk spent in (or nearest to) one room. */
interface Stop {
  room: string;
  from: number;
  to: number;
}

type LastTask = { name: string; room: string } | null;

const own = (w: BotWorld, mem: SmartMemory): readonly Fix[] => mem.track.get(w.selfId) ?? [];

/** Everything counts back from our last step before the meeting, however late in it we're asked. */
const ending = (w: BotWorld, mem: SmartMemory, now: number): Fix => own(w, mem).at(-1) ?? { at: now, x: w.x, y: w.y, room: w.placeId(w.x, w.y) };

function stops(w: BotWorld, mem: SmartMemory, end: number): Stop[] {
  const out: Stop[] = [];
  for (const f of own(w, mem)) {
    if (f.at < end - STORY_MS) continue;
    const s = out[out.length - 1];
    if (s) s.to = f.at;
    if (s?.room !== f.room) out.push({ room: f.room, from: f.at, to: f.at });
  }
  return out;
}

const alive = (w: BotWorld, mem: SmartMemory, id: string): boolean => {
  const p = w.player(id);
  return !!p && !p.dead && !p.disconnected && !mem.dead.has(id);
};

/** Our own position at a moment. */
function mine(w: BotWorld, mem: SmartMemory, t: number): Fix | null {
  let at: Fix | null = null;
  for (const f of own(w, mem)) {
    if (f.at > t + 200) break;
    at = f;
  }
  return at;
}

/** Who was near us for a good while, right up to the end. */
function company(w: BotWorld, mem: SmartMemory, end: number): string[] {
  const out: { id: string; n: number }[] = [];
  for (const [id, t] of mem.track) {
    if (id === w.selfId || !alive(w, mem, id) || (t.at(-1)?.at ?? 0) < end - 3000) continue;
    let from = Infinity;
    let to = 0;
    for (let i = t.length - 1; i >= 0 && t[i].at > end - 15_000; i--) {
      const me = mine(w, mem, t[i].at);
      if (!me || dist(me.x, me.y, t[i].x, t[i].y) > NEAR || (from !== Infinity && from - t[i].at > 2500)) break;
      from = t[i].at;
      to ||= from;
    }
    if (to - from >= 4000) out.push({ id, n: to - from });
  }
  return out.sort((a, b) => b.n - a.n).map((o) => o.id);
}

/** Living people we passed lately, latest first, with where we last saw them. */
function passed(w: BotWorld, mem: SmartMemory, end: number, ms: number): (Fix & { id: string })[] {
  return [...mem.track].flatMap(([id, t]) => {
    const f = t.at(-1);
    return f && id !== w.selfId && f.at >= end - ms && alive(w, mem, id) ? [{ id, ...f }] : [];
  }).sort((a, b) => b.at - a.at);
}

/** What really happened, for bots with nothing to hide. */
export function truth(w: BotWorld, mem: SmartMemory, lastTask: LastTask, now: number): Account {
  const { at: end, room } = ending(w, mem, now);
  const walk = stops(w, mem, end);
  const before = walk.slice(0, -1).reverse().find((s) => s.room !== room && s.to - s.from >= STOP_MS && !w.map.rooms.get(s.room)?.outdoor);
  const pal = company(w, mem, end)[0] ?? null;
  const other = passed(w, mem, end, 30_000).filter((p) => p.id !== pal);
  // Someone elsewhere says more than someone in here with us.
  const saw = other.find((p) => p.room !== room) ?? other[0];
  return {
    room,
    task: lastTask?.room === room ? lastTask.name : null,
    with: pal,
    before: before?.room ?? null,
    saw: saw ? { who: saw.id, room: saw.room } : null,
  };
}

/** Ms to walk from a point into a room, taking the closest way in we can guess at. */
function walkMs(w: BotWorld, x: number, y: number, room: string): number {
  if (w.placeId(x, y) === room) return 0;
  const r = w.map.rooms.get(room)!;
  const mid = w.nav.middle(r);
  // Being "in" a room starts at its edge, not in the middle.
  const inside = Math.min(...r.rects.map((q) => Math.min(q.w, q.h) / 2), 160);
  return (Math.max(0, w.walk(x, y, `mid:${room}`, mid.x, mid.y) - inside) / w.speed) * 1000;
}

/** Could somebody who was seen at `g` have been in `room` by the end? */
const fits = (w: BotWorld, g: Glimpse, room: string, end: number) => walkMs(w, g.x, g.y, room) <= end - g.at + 1500;

/** A task to say we were on: ours if there's one there, never one that people could check on. */
function excuse(w: BotWorld, mem: SmartMemory, lastTask: LastTask, room: string, watchers: boolean, rng: Rng): string | null {
  const mineAt = new Map(w.priv!.tasks.map((t) => [t.stationId, t.name]));
  const walked = own(w, mem);
  const ok = (st: StationDef) => {
    const def = TASK_DEFS[st.kind as TaskType];
    // Everyone has the same common tasks, and a scan can be seen.
    if (!def || (def.category === 'common' && !w.priv!.tasks.some((t) => t.type === def.type)) || (def.type === 'scan' && w.settings.visualTasks)) return false;
    // People who had us in view know which panels we never went near.
    return !watchers || walked.some((f) => f.room === room && stationDistance(st, f.x, f.y) < USE_RANGE + 15);
  };
  const here = w.taskSpots.filter((s) => s.st.room === room && ok(s.st)).map((s) => s.st);
  if (lastTask?.room === room && here.some((st) => TASK_DEFS[st.kind as TaskType].name === lastTask.name)) return lastTask.name;
  const best = here.map((st) => ({ name: mineAt.get(st.id) ?? TASK_DEFS[st.kind as TaskType].name, c: (mineAt.has(st.id) ? 2 : 0) + rng() })).sort((a, b) => b.c - a.c)[0];
  return best?.name ?? null;
}

/**
 * The lie an impostor tells: as much truth as possible, never anywhere near a
 * body it made, and nothing that someone who saw it (or has already spoken)
 * could contradict.
 */
export function cover(
  w: BotWorld, mem: SmartMemory, lastTask: LastTask, now: number, killRooms: readonly string[], bodyRoom: string | null, said: readonly Placed[], rng: Rng,
): Account {
  const last = ending(w, mem, now);
  const end = last.at;
  const walk = stops(w, mem, end);
  const m = w.pub!.meeting;
  const bad = new Set([...killRooms, ...(bodyRoom ? [bodyRoom] : [])]);
  const tells = (id: string) => id !== w.selfId && !w.isMate(id) && alive(w, mem, id);
  const seenBy = mem.seenBy.filter((g) => g.at > end - WITNESS_MS && g.at <= end + 500 && tells(g.id));
  // We called it in, so that's where we were, and everybody knows.
  const found = m?.kind === 'report' && m.callerId === w.selfId ? bodyRoom ?? last.room : null;

  const score = (id: string): number => {
    let c = rng() * 4;
    const visits = walk.filter((s) => s.room === id);
    const v = visits[visits.length - 1];
    if (v) c += 30 - ((end - v.to) / 1000) * 0.8 + Math.min(8, (v.to - v.from) / 1000) + (v.to >= end - 500 ? 20 : 0);
    // Made up from nothing: at least somewhere close to where we really were.
    else c -= 15 + walkMs(w, last.x, last.y, id) / 700;
    const saw = seenBy.filter((g) => g.room === id);
    if (saw.length) c += 10 + Math.min(6, saw.length);
    // Seen elsewhere too late to have made it there: the later, the surer they'll be.
    const off = seenBy.filter((g) => !fits(w, g, id, end));
    for (const g of new Map(off.map((o) => [o.id, o])).values()) c -= 100 + walkMs(w, g.x, g.y, id) / 100;
    // Whoever was in there would have noticed that we weren't.
    const metThere = (who: string, ms: number) => saw.some((g) => g.id === who && g.at > end - ms);
    for (const [who, t] of mem.track) {
      const f = t.at(-1);
      if (f && tells(who) && f.room === id && f.at > end - 12_000 && !metThere(who, 8000)) c -= 40;
    }
    for (const p of said) {
      if (!tells(p.by)) continue;
      if (p.who === w.selfId) c += p.room === id ? 60 : -10;
      else if (p.who === p.by && p.room === id && !metThere(p.by, 25_000)) c -= 45;
    }
    if (w.taskSpots.some((s) => s.st.room === id)) c += 4;
    if (w.priv!.tasks.some((t) => w.map.stations.get(t.stationId)?.room === id)) c += 4;
    if (lastTask?.room === id) c += 5;
    return c;
  };
  const rooms = w.map.def.rooms.filter((r) => !bad.has(r.id) && (!r.outdoor || last.room === r.id)).map((r) => ({ id: r.id, c: score(r.id) }));
  const room = found ?? (rooms.length ? rooms.reduce((a, b) => (b.c > a.c ? b : a)).id : last.room);
  const visit = walk.filter((s) => s.room === room).at(-1);

  // Someone who was really there with us until (almost) the end.
  const pals = !visit ? [] : company(w, mem, Math.min(end, visit.to))
    .filter((id) => tells(id) && seenBy.filter((g) => g.id === id && g.room === room && g.at > end - 15_000).length >= 3 && seenBy.some((g) => g.id === id && g.at > end - 5000));
  const pal = pals.find((id) => !said.some((p) => p.by === id && p.who === id && p.room !== room)) ?? null;

  // A real stop on the way, if there was one we can own up to.
  const stop = walk.filter((s) => s.room !== room && !bad.has(s.room) && !w.map.rooms.get(s.room)?.outdoor && s.to - s.from >= STOP_MS && s.to <= (visit?.from ?? end)).at(-1);
  // Only name people who'd say they saw us too, in places we admit to having been.
  const met = passed(w, mem, end, WITNESS_MS).find((p) => p.id !== pal && tells(p.id) && (p.room === room || p.room === stop?.room) && seenBy.some((g) => g.id === p.id));
  return {
    room,
    task: found !== null ? null : excuse(w, mem, lastTask, room, seenBy.some((g) => g.room === room), rng),
    with: pal,
    before: stop?.room ?? null,
    saw: met ? { who: met.id, room: met.room } : null,
  };
}
