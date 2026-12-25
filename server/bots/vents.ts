import { USE_RANGE } from '../../shared/constants';
import { dist } from '../../shared/geom';
import type { StationDef, VentDef } from '../../shared/map/types';
import type { BotBrain } from './BotBrain';
import { pointGoal } from './nav';
import type { BotWorld } from './world';

/** Vents reachable from one, each with the hops to get there. */
export function ventRoutes(w: BotWorld, from: string): Map<string, string[]> {
  const out = new Map<string, string[]>([[from, []]]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift()!;
    for (const n of w.map.vents.get(id)?.links ?? []) {
      if (out.has(n)) continue;
      out.set(n, [...out.get(id)!, n]);
      queue.push(n);
    }
  }
  return out;
}

const HOP_COST = 110;

/** Walk to a vent, crawl along its links and climb out at the far end. */
export class VentTrip {
  private nextAt = 0;
  private inside = false;
  private readonly giveUpAt: number;

  constructor(
    private readonly entry: VentDef,
    private hops: string[],
    now: number,
    /** Wait inside until nobody's looking, and don't climb in with someone watching (impostors). */
    private readonly sneaky: boolean,
    patience = 15_000,
  ) {
    this.giveUpAt = now + patience;
  }

  /** The best way through the vents to a station, if it beats `limit` units of walking. */
  static shortcut(w: BotWorld, st: StationDef, limit: number): VentTrip | null {
    let best: { entry: VentDef; hops: string[] } | null = null;
    let bestCost = limit;
    for (const v of w.map.vents.values()) {
      const to = w.walk(w.x, w.y, `vent:${v.id}`, v.x, v.y);
      if (to > bestCost) continue;
      for (const [id, hops] of ventRoutes(w, v.id)) {
        if (!hops.length) continue;
        const out = w.map.vents.get(id)!;
        const cost = to + hops.length * HOP_COST + w.toStation(out.x, out.y, st.id);
        if (cost < bestCost) [best, bestCost] = [{ entry: v, hops }, cost];
      }
    }
    return best && new VentTrip(best.entry, best.hops, w.snap!.time, false, (bestCost / w.speed) * 1000 + 6000);
  }

  /** Returns false when the trip is over (or was called off). */
  tick(b: BotBrain, now: number): boolean {
    const w = b.w!;
    const at = w.priv!.venting;
    const watched = () => w.visible(now).some((s) => !s.mate);
    if (!at) {
      if (this.inside && now > this.nextAt) return false;
      if (this.inside) return true;
      if (now > this.giveUpAt) return false;
      if (this.sneaky && dist(w.x, w.y, this.entry.x, this.entry.y) < 160 && watched()) return false;
      if (b.go(pointGoal(`vent:${this.entry.id}`, this.entry.x, this.entry.y, USE_RANGE - 8, `vent:${this.entry.id}`), now)) return true;
      if (dist(w.x, w.y, this.entry.x, this.entry.y) > USE_RANGE) return false;
      b.send({ t: 'vent', action: 'enter', ventId: this.entry.id });
      this.inside = true;
      this.nextAt = now + 450 + b.rng() * 500;
      return true;
    }
    if (now < this.nextAt) return true;
    if (this.hops.length) {
      b.send({ t: 'vent', action: 'move', ventId: this.hops.shift()! });
      this.nextAt = now + 450 + b.rng() * 600;
      return true;
    }
    if (this.sneaky && watched() && now < this.giveUpAt + 6000) {
      // Someone's out there: sit tight, or try the next vent along.
      const links = w.map.vents.get(at)?.links ?? [];
      if (links.length && b.rng() < 0.3) this.hops = [links[Math.floor(b.rng() * links.length)]];
      this.nextAt = now + 500 + b.rng() * 500;
      return true;
    }
    b.send({ t: 'vent', action: 'exit' });
    b.mover.clear();
    this.nextAt = now + 400;
    return true;
  }
}
