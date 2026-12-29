import { dist, pointInRect } from '../../../shared/geom';
import type { BotWorld, Seen } from '../world';
import type { Fix, SmartMemory } from './memory';

/** What a kill (or a vent) at one spot would look like to everyone else. */
export interface Scene {
  /** People who'd see it happen. */
  eyes: Seen[];
  /** 0-1: how likely it is that someone we can't account for walks in within a few seconds. */
  soon: number;
}

/** How far ahead "about to walk in" looks. */
const AHEAD_MS = 2500;
/** Older sightings say nothing about where someone is now. */
const STALE_MS = 14_000;

/** Which way someone was walking when last seen, in units per second (0, 0 when they stood still). */
export function heading(t: readonly Fix[] | undefined): { vx: number; vy: number } {
  const b = t?.[t.length - 1];
  const a = b && [...t!].reverse().find((f) => b.at - f.at > 250);
  if (!a || !b || b.at - a.at > 2500) return { vx: 0, vy: 0 };
  const s = 1000 / (b.at - a.at);
  return { vx: (b.x - a.x) * s, vy: (b.y - a.y) * s };
}

/** Walking towards (1), away from (-1) or neither (0). */
function towards(t: readonly Fix[] | undefined, fx: number, fy: number, x: number, y: number): number {
  const { vx, vy } = heading(t);
  const v = Math.hypot(vx, vy);
  const d = dist(fx, fy, x, y);
  return v < 30 || d < 1 ? 0 : (vx * (x - fx) + vy * (y - fy)) / (v * d);
}

/**
 * Who would see something happen at (x, y), and who might turn up. Goes by who's
 * on screen and where the others were last seen heading. `overlooks` stands in
 * for the people one misses at the edge of the screen.
 */
export function look(w: BotWorld, mem: SmartMemory, seen: readonly Seen[], x: number, y: number, now: number, ignore: string | null, overlooks: (id: string) => boolean): Scene {
  const sight = w.crewVision(now);
  const eyes: Seen[] = [];
  let calm = 1;
  for (const o of seen) {
    if (o.mate || o.id === ignore) continue;
    const d = dist(o.x, o.y, x, y);
    if (dist(o.x, o.y, w.x, w.y) > 170 && overlooks(o.id)) continue;
    if (d <= sight && w.clearSight(o.x, o.y, x, y)) eyes.push(o);
    else if (d < sight + 260) {
      const to = towards(mem.track.get(o.id), o.x, o.y, x, y);
      calm *= 1 - (to > 0.4 ? 0.6 : to < -0.3 ? 0.08 : 0.25) * (d < sight + 110 ? 1 : 0.6);
    }
  }
  for (const [id, l] of mem.last) {
    const age = now - l.at;
    if (id === ignore || age > STALE_MS || w.isMate(id) || mem.dead.has(id) || seen.some((o) => o.id === id)) continue;
    const d = dist(l.x, l.y, x, y);
    // Could they be here by then?
    if (d > sight * 0.7 + ((age + AHEAD_MS) / 1000) * w.speed) continue;
    const to = towards(mem.track.get(id), l.x, l.y, x, y);
    calm *= 1 - 0.42 * Math.exp(-age / 7000) * (to > 0.4 ? 1.4 : to < -0.3 ? 0.4 : 0.8);
  }
  // The red light on a camera means somebody's watching.
  if (w.pub!.camsInUse && w.map.cameras.some((c) => pointInRect(x, y, c.view))) calm *= 0.3;
  return { eyes, soon: 1 - calm };
}

/** Would someone be standing in the way? People we saw lately whose spot lies on our walk to a station. */
export function onTheWay(w: BotWorld, mem: SmartMemory, stationId: string, now: number, ms = 8000): number {
  const direct = w.toStation(w.x, w.y, stationId);
  let n = 0;
  for (const [id, l] of mem.last) {
    if (now - l.at > ms || w.isMate(id) || mem.dead.has(id)) continue;
    if (dist(w.x, w.y, l.x, l.y) + w.toStation(l.x, l.y, stationId) - direct < 130) n++;
  }
  return n;
}
