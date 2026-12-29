import { dist } from '../../shared/geom';
import type { Rng } from '../../shared/rng';
import type { BotWorld, Seen, SeenBody } from './world';

/** Something seen that settles it (or as good as). Remembered for the whole game. */
export interface Proof {
  kind: 'kill' | 'vent' | 'shift';
  who: string;
  /** Who was killed, or who they turned into. */
  other: string | null;
  room: string;
  at: number;
}

export interface Visit {
  room: string;
  from: number;
  to: number;
}

export interface Sighting {
  x: number;
  y: number;
  room: string;
  at: number;
  /** How many others stood near them. */
  company: number;
}

/** Two people this close together count as being together. */
const TOGETHER = 260;
/** Being out of sight for this long ends a stretch of keeping an eye on someone. */
const STREAK_GAP = 2500;

/** What one bot has seen so far, and what it makes of it. Players are always who they looked like. */
export class Memory {
  readonly last = new Map<string, Sighting>();
  /** player id (own id included) -> rooms they were seen in, oldest first. */
  readonly trail = new Map<string, Visit[]>();
  /** player -> who was last seen next to them, and when. */
  readonly pairs = new Map<string, Map<string, number>>();
  readonly streak = new Map<string, { from: number; to: number }>();
  /** Gut feeling per player: 0 is neutral, 100 is certain, negative is trusted. */
  readonly sus = new Map<string, number>();
  readonly proofs: Proof[] = [];
  /** Players who can't be impostors (seen on the MedBay scanner). */
  readonly cleared = new Set<string>();
  /** Everyone we know is dead, including the ones nobody has reported. */
  readonly dead = new Set<string>();
  /** Deaths noticed on the vitals screen: player -> when. */
  readonly vitals = new Map<string, number>();
  readonly myKills = new Set<string>();
  /** Bodies found this round. */
  readonly bodies = new Map<number, SeenBody>();
  /** Seen walking away from a panel without the task bar moving: player -> room. */
  readonly faked = new Map<string, string>();
  atBody: { who: string; victim: string; room: string }[] = [];

  /** When this round began (everyone starts it standing together). */
  roundAt = 0;

  /** Who is standing at a task right now, where, and since when. */
  protected readonly atTask = new Map<string, { x: number; y: number; since: number }>();
  protected bar = 0;
  protected barAt = 0;
  protected prev = new Map<number, Seen>();
  protected prevAt = 0;
  protected puffs: { x: number; y: number }[] = [];

  /** Someone opened a vent close enough to notice. */
  puff(x: number, y: number): void {
    this.puffs.push({ x, y });
  }

  add(id: string, n: number): void {
    this.sus.set(id, Math.max(-60, Math.min(100, (this.sus.get(id) ?? 0) + n)));
  }

  susOf(id: string): number {
    if (this.cleared.has(id)) return -60;
    return this.sus.get(id) ?? 0;
  }

  proofOn(id: string): Proof | undefined {
    return this.proofs.find((p) => p.who === id);
  }

  prove(p: Proof, weight: number): void {
    if (!this.proofs.some((q) => q.who === p.who && q.kind === p.kind)) this.proofs.push(p);
    this.sus.set(p.who, Math.max(this.sus.get(p.who) ?? 0, weight));
  }

  /** Back to the ship after a meeting: hunches fade, proof doesn't. */
  newRound(now: number): void {
    this.roundAt = now;
    for (const [id, v] of this.sus) if (!this.proofOn(id)) this.sus.set(id, v * 0.65);
    this.bodies.clear();
    this.atBody = [];
    this.pairs.clear();
    this.streak.clear();
    this.atTask.clear();
    this.vitals.clear();
    this.faked.clear();
    this.last.clear();
    this.trail.clear();
    this.prev.clear();
    this.puffs = [];
  }

  /**
   * Take in what's on screen. `attention` is the chance of noticing something
   * out of the corner of the eye (low while a mini-game covers the screen).
   * Returns bodies seen for the first time.
   */
  observe(w: BotWorld, now: number, attention: number, rng: Rng): SeenBody[] {
    const seen = w.visible(now);
    const cur = new Map(seen.map((s) => [s.eid, s]));
    const fresh = now - this.prevAt < 500 ? this.prev : new Map<number, Seen>();
    const noticed = (x: number, y: number) => dist(w.x, w.y, x, y) < 130 || rng() < attention;
    this.visit(w.selfId, w.placeId(w.x, w.y), now);

    for (const s of seen) {
      const room = w.placeId(s.x, s.y);
      let company = 0;
      for (const o of seen) {
        if (o === s || dist(o.x, o.y, s.x, s.y) > TOGETHER) continue;
        company++;
        let m = this.pairs.get(s.id);
        if (!m) this.pairs.set(s.id, (m = new Map()));
        m.set(o.id, now);
      }
      this.last.set(s.id, { x: s.x, y: s.y, room, at: now, company });
      this.visit(s.id, room, now);
      const st = this.streak.get(s.id);
      if (st && now - st.to < STREAK_GAP) {
        st.to = now;
        // Alone together all this time and nothing happened.
        if (!w.impostor && seen.length === 1 && now - st.from > 14_000 && now - st.from < 14_200) this.add(s.id, -14);
      } else this.streak.set(s.id, { from: now, to: now });
      if (s.scanning && !w.impostor) this.cleared.add(s.id);
      const was = fresh.get(s.eid);
      if (was && was.id !== s.id && !s.mate && w.alive && noticed(s.x, s.y)) {
        this.prove({ kind: 'shift', who: was.id, other: s.id, room, at: now }, 62);
        if (!w.impostor) this.add(s.id, 30);
      }
    }

    if (!w.impostor && w.alive) this.watchTasks(w, seen, now);

    for (const v of this.puffs.splice(0)) {
      if (!w.alive || !w.canSee(v.x, v.y, now) || !noticed(v.x, v.y)) continue;
      const gone = [...fresh.values()].find((s) => !cur.has(s.eid) && dist(s.x, s.y, v.x, v.y) < 100);
      const out = seen.find((s) => !fresh.has(s.eid) && dist(s.x, s.y, v.x, v.y) < 40);
      const who = gone ?? out;
      if (who && !who.mate) this.prove({ kind: 'vent', who: who.id, other: null, room: w.placeId(v.x, v.y), at: now }, w.engineersPossible ? 32 : 85);
    }

    const found: SeenBody[] = [];
    for (const b of w.bodies(now)) {
      if (this.bodies.has(b.id)) continue;
      this.bodies.set(b.id, b);
      this.dead.add(b.victim);
      if (this.myKills.has(b.victim)) continue;
      found.push(b);
      if (!w.alive) continue;
      const room = w.placeId(b.x, b.y);
      const sawAlive = [...fresh.values()].some((s) => s.id === b.victim);
      const near = seen.filter((s) => s.id !== b.victim).sort((p, q) => dist(p.x, p.y, b.x, b.y) - dist(q.x, q.y, b.x, b.y));
      // They were standing there a moment ago and now someone is on top of the body.
      const killer = near[0];
      if (killer && (sawAlive || now - b.at < 700) && dist(killer.x, killer.y, b.x, b.y) < 45 && noticed(b.x, b.y)) {
        if (!killer.mate) this.prove({ kind: 'kill', who: killer.id, other: b.victim, room, at: now }, 100);
        continue;
      }
      const by = near.filter((s) => dist(s.x, s.y, b.x, b.y) < 230);
      for (const s of by) {
        if (s.mate) continue;
        this.atBody.push({ who: s.id, victim: b.victim, room });
        this.add(s.id, by.length === 1 ? 26 : 10);
      }
    }
    this.prev = cur;
    this.prevAt = now;
    return found;
  }

  /**
   * The oldest trick in the book: did the task bar move when they walked away
   * from that panel? (Only if the lobby shows the bar live.)
   */
  protected watchTasks(w: BotWorld, seen: Seen[], now: number): void {
    if (w.settings.taskBarUpdates !== 'always') return;
    const bar = w.pub!.taskBar ?? 0;
    const moved = bar > this.bar + 1e-6;
    if (moved) this.barAt = now;
    this.bar = bar;
    for (const s of seen) {
      const t = this.atTask.get(s.id);
      if (t && dist(t.x, t.y, s.x, s.y) < 3) continue;
      if (t && now - t.since > 1800) this.leftTask.push({ id: s.id, x: t.x, y: t.y, at: now });
      this.atTask.set(s.id, { x: s.x, y: s.y, since: now });
    }
    for (const id of [...this.atTask.keys()]) if (!seen.some((s) => s.id === id)) this.atTask.delete(id);
    this.leftTask = this.leftTask.filter((l) => {
      const ticked = this.barAt > l.at - 2600;
      if (!ticked && now - l.at < 600) return true;
      const spot = w.spotAt(l.x, l.y);
      if (!spot || w.pub!.sabotage?.kind === 'comms') return false;
      if (ticked) this.add(l.id, spot.whole ? -9 : -6);
      else if (spot.whole) {
        this.add(l.id, 22);
        this.faked.set(l.id, spot.st.room);
      }
      return false;
    });
  }
  protected leftTask: { id: string; x: number; y: number; at: number }[] = [];

  protected visit(id: string, room: string, now: number): void {
    let t = this.trail.get(id);
    if (!t) this.trail.set(id, (t = []));
    const v = t[t.length - 1];
    if (v && v.room === room && now - v.to < 6000) v.to = now;
    else t.push({ room, from: now, to: now });
    if (t.length > 14) t.shift();
  }

  /** Where someone was seen at some point after `since`, latest first. */
  roomsOf(id: string, since: number): string[] {
    return [...new Set((this.trail.get(id) ?? []).filter((v) => v.to >= since).map((v) => v.room).reverse())];
  }

  /** People seen in a room after `since`, latest first. */
  seenIn(room: string, since: number, selfId: string): string[] {
    const out: { id: string; at: number }[] = [];
    for (const [id, t] of this.trail) {
      if (id === selfId) continue;
      const v = t.filter((x) => x.room === room && x.to >= since).pop();
      if (v) out.push({ id, at: v.to });
    }
    return out.sort((a, b) => b.at - a.at).map((o) => o.id);
  }

  /** Watched for a good while right up to now, so they can't have done what just happened elsewhere. */
  hadEyesOn(id: string, now: number, ms = 18_000): boolean {
    const s = this.streak.get(id);
    return !!s && now - s.to < STREAK_GAP + 500 && s.to - s.from > ms;
  }
}
