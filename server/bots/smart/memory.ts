import { dist } from '../../../shared/geom';
import type { Rng } from '../../../shared/rng';
import { Memory } from '../memory';
import type { BotWorld, SeenBody } from '../world';
import type { Judge } from './judge';

/** Where someone was at one moment. */
export interface Fix {
  at: number;
  x: number;
  y: number;
  room: string;
}

/** Someone who had us in their sights (as far as we could tell by looking at them). */
export interface Glimpse extends Fix {
  id: string;
}

/** A note is made at least this often while someone is in view... */
const FIX_MS = 1000;
/** ...and whenever they've moved this far. */
const FIX_STEP = 45;

/**
 * Memory that also keeps the whole round's film: where everyone was seen and
 * when, and who could have seen us. It's all built from the same view a person
 * in this seat has on their screen (see BotWorld).
 */
export class SmartMemory extends Memory {
  /** player id (own id included) -> where they were seen this round, oldest first. */
  readonly track = new Map<string, Fix[]>();
  /** Everyone else who could have seen us this round, and where we were then, oldest first. */
  readonly seenBy: Glimpse[] = [];
  /** Body -> when we came across it. */
  readonly foundAt = new Map<number, number>();
  /** Where small changes of heart go once there's a casebook to put them in. */
  hunch: ((id: string, n: number) => void) | null = null;
  private readonly glimpsed = new Map<string, number>();
  /** Weighs the evidence. Until it's set, gut feeling works like a plain bot's. */
  judge: Judge | null = null;

  override newRound(now: number): void {
    super.newRound(now);
    this.track.clear();
    this.seenBy.length = 0;
    this.glimpsed.clear();
    this.foundAt.clear();
  }

  override observe(w: BotWorld, now: number, attention: number, rng: Rng): SeenBody[] {
    const found = super.observe(w, now, attention, rng);
    for (const b of found) this.foundAt.set(b.id, now);
    if (!w.alive) return found;
    this.fix(w.selfId, w.x, w.y, w, now);
    const sight = w.crewVision(now);
    for (const s of w.visible(now)) {
      this.fix(s.id, s.x, s.y, w, now);
      if (s.mate || dist(s.x, s.y, w.x, w.y) > sight || !w.clearSight(s.x, s.y, w.x, w.y)) continue;
      if (now - (this.glimpsed.get(s.id) ?? -Infinity) < FIX_MS) continue;
      this.glimpsed.set(s.id, now);
      this.seenBy.push({ id: s.id, at: now, x: w.x, y: w.y, room: w.placeId(w.x, w.y) });
    }
    return found;
  }

  private fix(id: string, x: number, y: number, w: BotWorld, now: number): void {
    let t = this.track.get(id);
    if (!t) this.track.set(id, (t = []));
    const last = t[t.length - 1];
    if (last && now - last.at < FIX_MS && dist(last.x, last.y, x, y) < FIX_STEP) return;
    t.push({ at: now, x, y, room: w.placeId(x, y) });
  }

  override add(id: string, n: number): void {
    super.add(id, n);
    this.hunch?.(id, n);
  }

  /** Same scale as before (0 neutral, 60 and up solid), but worked out by the judge. */
  override susOf(id: string): number {
    const j = this.judge;
    if (!j) return super.susOf(id);
    const [p, base] = [j.p(id), j.base];
    return p >= base ? (100 * (p - base)) / Math.max(0.01, 1 - base) : (-60 * (base - p)) / base;
  }

  /** The last place someone was seen before `t`, and the first after it. */
  around(id: string, t: number): { before: Fix | null; after: Fix | null } {
    let before: Fix | null = null;
    for (const f of this.track.get(id) ?? []) {
      if (f.at > t) return { before, after: f };
      before = f;
    }
    return { before, after: null };
  }
}
