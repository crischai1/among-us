import { dist } from '../../../shared/geom';
import { maxImpostors } from '../../../shared/rules/roles';
import type { VoteResults } from '../../../shared/types';
import type { BotWorld } from '../world';
import { ventRoutes } from '../vents';
import { Judge } from './judge';
import type { Reason } from './lines';
import type { Heard } from './listen';
import type { Fix, SmartMemory } from './memory';

/** One death: who, where and between when. */
export interface Case {
  key: string;
  victim: string;
  room: string | null;
  spot: { x: number; y: number } | null;
  /** Last seen alive (by us), and found dead. */
  from: number;
  to: number;
  /** Player -> how well placed they were to do it (1: nothing speaks for or against). */
  chance: Map<string, number>;
  reasons: Map<string, Reason>;
}

/** Something said out loud. */
export interface Statement {
  by: string;
  heard: Heard;
}

/** Hops through a vent take about this long to walk. */
const HOP = 110;
/** How often two honest stories don't fit together, against how often it's because of a lie. */
const CLASH = 0.6;
/** Someone this close to where a body was found could have done it, even while we were watching. */
const AT_SCENE = 240;
/** People this close together are together. */
const NEAR = 260;

/**
 * Everything one bot holds for and against the others, all game long: what it
 * saw, what it was told and by whom, who died where, and how people voted.
 * Each piece is handed to the judge as "how well would this fit if the
 * impostors were these people".
 */
export class Casebook {
  readonly judge: Judge;
  /** Why each piece of evidence speaks against someone, in words. */
  private readonly why = new Map<string, Map<string, Reason>>();
  private readonly gut = new Map<string, number>();
  private readonly known = new Set<string>();
  readonly cases: Case[] = [];
  private round = 0;
  private statements = 0;

  constructor(
    private readonly w: BotWorld,
    private readonly mem: SmartMemory,
    players: number,
    /** Leave this one out: they know it isn't them. Impostors pass null, to see what everyone else sees. */
    self: string | null,
  ) {
    const ids = (w.pub?.players ?? []).map((p) => p.id).filter((id) => id !== self);
    this.judge = new Judge(ids, Math.min(w.settings.impostors, maxImpostors(players)));
  }

  private get shifters(): boolean {
    return this.w.settings.shapeshifterCount > 0 && this.w.settings.shapeshifterChance > 0;
  }

  private because(key: string, id: string, r: Reason): void {
    let m = this.why.get(key);
    if (!m) this.why.set(key, (m = new Map()));
    m.set(id, r);
    this.sorted.clear();
  }

  newRound(): void {
    this.round++;
  }

  // ---- what we saw ourselves ----

  /** Small things that add up: a task bar that moved at the right time, being alone together and living to tell. */
  hunch(id: string, n: number): void {
    // Doubts have their own entries below. Only the reassuring ones land here.
    if (n >= 0) return;
    const sum = Math.max(-26, (this.gut.get(id) ?? 0) + n);
    this.gut.set(id, sum);
    this.judge.lean(`gut:${id}`, id, Math.exp(sum / 16));
  }

  /** Look over what memory has gathered since last time. Cheap when nothing is new. */
  gather(): void {
    const { w, mem, judge } = this;
    const once = (key: string) => !this.known.has(key) && !!this.known.add(key);
    for (const p of mem.proofs) {
      const key = `saw:${p.kind}:${p.who}`;
      if (!once(key)) continue;
      const room = w.roomName(p.room) ?? 'the hallway';
      // Nobody talks us out of what we saw. Though with a shapeshifter about, who it looked like proves less.
      const doubt = p.kind === 'vent' && w.engineersPossible ? 0.35 : p.kind === 'shift' ? 0.02 : this.shifters ? 0.1 : 0;
      judge.note(key, (imp) => (imp(p.who) ? 1 : doubt));
      this.because(key, p.who, p.kind === 'kill' ? { k: 'kill', victim: w.name(p.other), room } : p.kind === 'vent' ? { k: 'vent', room } : { k: 'shift', as: w.name(p.other) });
    }
    for (const id of mem.cleared) if (once(`scan:${id}`)) judge.note(`scan:${id}`, (imp) => (imp(id) ? 0.01 : 1));
    for (const [id, room] of mem.faked) {
      const key = `faked:${this.round}:${id}:${room}`;
      if (!once(key)) continue;
      judge.lean(key, id, 3.2);
      this.because(key, id, { k: 'faked', room: w.roomName(room) ?? 'the hallway' });
    }
    for (const a of mem.atBody) {
      const key = `at:${a.victim}:${a.who}`;
      if (!once(key)) continue;
      judge.lean(key, a.who, 2.4);
      this.because(key, a.who, { k: 'atBody', victim: w.name(a.victim) });
    }
  }

  // ---- who could have done it ----

  private walk(x: number, y: number, room: string, spot: { x: number; y: number } | null): number {
    const { w } = this;
    const r = w.map.rooms.get(room);
    if (!r) return 0;
    const mid = w.nav.middle(r);
    const d = w.walk(x, y, `mid:${room}`, mid.x, mid.y);
    // The distance to the middle of the room is known; the body may be on the near side of it.
    return Math.max(spot ? dist(x, y, spot.x, spot.y) : 0, d - (spot ? dist(mid.x, mid.y, spot.x, spot.y) : 160));
  }

  /** The way an impostor could take: on foot, or down one vent and up another. */
  private way(f: Fix, room: string, spot: { x: number; y: number } | null): number {
    const { w } = this;
    let best = this.walk(f.x, f.y, room, spot);
    if (best < 350) return best;
    const at = spot ?? w.nav.middle(w.map.rooms.get(room)!);
    for (const v of w.map.vents.values()) {
      const to = dist(f.x, f.y, v.x, v.y);
      if (to > best || to > 400) continue;
      for (const [id, hops] of ventRoutes(w, v.id)) {
        const o = w.map.vents.get(id)!;
        best = Math.min(best, w.walk(f.x, f.y, `vent:${v.id}`, v.x, v.y) + hops.length * HOP + dist(o.x, o.y, at.x, at.y) * 1.2);
      }
    }
    return best;
  }

  /** How long, between `from` and `to`, someone could have been at the scene, given every moment we saw them. */
  private freeTime(id: string, c: Case): number {
    const { w } = this;
    const speed = w.speed / 1000;
    const span = Math.max(1, c.to - c.from);
    const fixes = (this.mem.track.get(id) ?? []).filter((f) => f.at >= c.from - 20_000 && f.at <= c.to + 500);
    if (!fixes.length) return 1;
    let free = 0;
    const gap = (a: Fix | null, b: Fix | null) => {
      const t0 = a?.at ?? -Infinity;
      const t1 = b?.at ?? Infinity;
      if (t1 - t0 < 1700) {
        // In sight the whole time between two looks. That's an alibi, unless it was right there.
        if (c.spot && a && b && Math.min(dist(a.x, a.y, c.spot.x, c.spot.y), dist(b.x, b.y, c.spot.x, c.spot.y)) < AT_SCENE) free += Math.max(0, Math.min(c.to, t1) - Math.max(c.from, t0));
        return;
      }
      const reach = (f: Fix | null) => (!f ? 0 : c.room ? this.way(f, c.room, c.spot) / speed / 1.1 : 1200);
      const lo = Math.max(c.from, t0 + reach(a));
      const hi = Math.min(c.to, t1 - reach(b));
      if (hi > lo) free += hi - lo;
    };
    gap(null, fixes[0]);
    for (let i = 1; i < fixes.length; i++) gap(fixes[i - 1], fixes[i]);
    gap(fixes[fixes.length - 1], null);
    return Math.min(1, free / span);
  }

  /** Someone turned up dead. `room` and `spot` as far as known; call again when more comes out. */
  death(victim: string, room: string | null, spot: { x: number; y: number } | null, now: number): Case {
    const { w, mem } = this;
    const key = `kill:${victim}`;
    let c = this.cases.find((x) => x.key === key);
    if (!c) {
      const seen = mem.track.get(victim);
      const last = seen?.[seen.length - 1];
      const found = [...mem.bodies.values()].find((b) => b.victim === victim);
      // Nobody dies while everyone still stands around the table.
      c = { key, victim, room, spot: spot ?? (found ? { x: found.x, y: found.y } : null), from: Math.max(mem.roundAt + 5000, last?.at ?? 0), to: Math.max(now, mem.roundAt + 6000), chance: new Map(), reasons: new Map() };
      this.cases.push(c);
      this.judge.settle(victim, false);
    }
    c.room ??= room;
    c.spot ??= spot;
    const seen = mem.track.get(victim);
    const last = seen?.[seen.length - 1] ?? null;
    for (const id of this.judge.ids) {
      if (id === victim || w.player(id)?.dead) continue;
      const free = this.freeTime(id, c);
      // Someone nobody can place is a better bet than someone seen now and then: impostors keep out of sight.
      let n = 0.02 + (free >= 1 ? 1.3 : free);
      const mine = (mem.track.get(id) ?? []).filter((f) => f.at >= c.from - 12_000 && f.at <= c.to);
      if (free > 0.02) {
        // With the victim the last time we saw them.
        const by = last && mine.filter((f) => Math.abs(f.at - last.at) < 1600).sort((a, b) => dist(a.x, a.y, last.x, last.y) - dist(b.x, b.y, last.x, last.y))[0];
        if (last && by && c.to - last.at < 45_000 && dist(by.x, by.y, last.x, last.y) < NEAR) {
          n += 0.7 * Math.exp(-(c.to - last.at) / 25_000);
          c.reasons.set(id, { k: 'lastWith', victim: w.name(victim), room: w.roomName(last.room) ?? 'the hallway', alone: this.alone(last, id, victim) });
        }
        // Seen close to the scene, or on the way there.
        const close = c.room && mine.map((f) => ({ f, d: this.walk(f.x, f.y, c.room!, c.spot) })).sort((a, b) => a.d - b.d)[0];
        if (close && close.d < 320) {
          n += 0.25 * Math.exp(-close.d / 260);
          // Standing around where the round began isn't going anywhere.
          if (!c.reasons.has(id) && mine.some((f) => f.at < close.f.at && this.walk(f.x, f.y, c.room!, c.spot) > close.d + 120)) c.reasons.set(id, { k: 'headed', room: w.roomName(c.room) ?? 'the hallway' });
        }
      } else c.reasons.delete(id);
      c.chance.set(id, n);
    }
    // Everybody else is accounted for.
    const open = [...c.chance].filter(([, n]) => n > 0.3);
    if (open.length === 1 && c.chance.size > 2 && c.room) c.reasons.set(open[0][0], { k: 'only', room: w.roomName(c.room) ?? 'the hallway' });
    const { chance } = c;
    this.judge.note(key, (imp) => {
      let sum = 0;
      let n = 0;
      for (const [id, v] of chance) {
        if (!imp(id)) continue;
        sum += v;
        n++;
      }
      return n ? 0.04 + sum / n : 0.04;
    });
    for (const [id, r] of c.reasons) this.because(key, id, r);
    return c;
  }

  /** Nobody else (us included) was near the victim when we last saw them with someone. */
  private alone(last: Fix, id: string, victim: string): boolean {
    return ![...this.mem.track].some(([other, t]) => other !== id && other !== victim && t.some((f) => Math.abs(f.at - last.at) < 1600 && dist(f.x, f.y, last.x, last.y) < NEAR * 1.4));
  }

  /** We know for a fact they weren't there when it happened. */
  couldnt(id: string, victim: string): boolean {
    return (this.cases.find((c) => c.victim === victim)?.chance.get(id) ?? 1) < 0.06;
  }

  // ---- what people say ----

  /** Weigh a statement. Everyone may be lying, impostors have reason to. */
  testify(s: Statement, dead: (id: string) => boolean): void {
    const { by, heard: h } = s;
    const { judge } = this;
    // About ourselves, we know better.
    const self = this.w.selfId;
    const knows = !judge.ids.includes(self);
    const key = (what: string, who: string) => `said:${this.round}:${by}:${what}:${who}`;
    const pair = (k: string, who: string, trueFit: number, wrongFit: number, lieFit: number, mateFit: number) => {
      judge.note(k, (imp) => (imp(by) ? (imp(who) ? mateFit : lieFit) : imp(who) ? trueFit : wrongFit));
    };
    switch (h.k) {
      case 'accuse': {
        if (dead(h.who) || h.who === by) return;
        if (h.witness && h.witness !== 'fake') {
          if (h.who === self && knows) {
            // It wasn't us. They're lying, or they saw a shapeshifter.
            if (h.witness === 'vent' && this.w.priv?.role === 'engineer') return;
            judge.lean(key('sawme', self), by, this.shifters ? 2.5 : 12);
            this.because(key('sawme', self), by, { k: 'framed' });
            return;
          }
          const engineer = h.witness === 'vent' && this.w.engineersPossible;
          // Hitting back with the same claim is what anyone caught would do.
          const back = judge.has(`said:${this.round}:${h.who}:saw:${by}`);
          pair(key('saw', h.who), h.who, back ? 0.6 : 1, engineer ? 0.35 : this.shifters ? 0.12 : 0.025, back ? 0.6 : 0.22, 0.01);
          this.because(key('saw', h.who), h.who, { k: 'accused', by: this.w.name(by), saw: h.witness });
          return;
        }
        if (h.who === self && knows) return;
        // The tenth person to say it adds little.
        const others = judge.keys().filter((k) => k.startsWith(`said:${this.round}:`) && k.endsWith(`:sus:${h.who}`) && k !== key('sus', h.who)).length;
        const soft = h.witness === 'fake' ? 0.5 : 1 - 0.3 / (1 + others);
        if (!judge.has(key('sus', h.who))) pair(key('sus', h.who), h.who, 1, soft, 0.9, 0.35);
        this.because(key('sus', h.who), h.who, { k: 'accused', by: this.w.name(by), saw: null });
        return;
      }
      case 'clear':
        if (h.who === self || h.who === by || dead(h.who)) return;
        pair(key('clear', h.who), h.who, h.scan ? 0.04 : 0.5, 1, 0.6, h.scan ? 0.5 : 0.9);
        return;
      case 'with':
        if (h.who === self || h.who === by || dead(h.who)) return;
        // Together the whole time: it clears both, or neither.
        judge.note(key('with', h.who), (imp) => (imp(by) ? (imp(h.who) ? 1 : 0.75) : imp(h.who) ? 0.45 : 1));
        return;
      case 'either': {
        const of = h.of.filter((id) => judge.ids.includes(id) && !dead(id));
        if (of.length > 1) judge.note(key('either', of.join('+')), (imp) => (imp(by) ? 0.9 : of.some(imp) ? 1 : 0.7));
        return;
      }
      default:
    }
  }

  /** "It was me." Half the time that's a joke, but it isn't nothing. */
  confess(by: string): void {
    const key = `said:${this.round}:${by}:confess:${by}`;
    this.judge.lean(key, by, 7);
    this.because(key, by, { k: 'confessed' });
  }

  /** They say they didn't mean it. Swearing to something and then dropping it still looks odd. */
  takeBack(by: string): void {
    const mine = this.judge.keys().filter((k) => k.startsWith(`said:${this.round}:${by}:`));
    if (mine.some((k) => k.split(':')[3] === 'saw')) this.judge.lean(`wobbly:${this.round}:${by}`, by, 1.5);
    for (const k of mine) if (/^(?:saw|sus|sawme|confess|either)$/.test(k.split(':')[3])) this.judge.forget(k);
  }

  /** Something that only speaks against one person, with the reason why. */
  against(key: string, id: string, n: number, why: Reason): void {
    this.judge.lean(`${key}:${this.round}`, id, n);
    this.because(`${key}:${this.round}`, id, why);
  }

  /** Two stories that can't both be true. */
  clash(a: string, b: string): void {
    const key = `clash:${this.round}:${[a, b].sort().join(':')}`;
    this.judge.note(key, (imp) => (imp(a) || imp(b) ? 1 : CLASH));
    this.because(key, a, { k: 'story', other: this.w.name(b) });
    this.because(key, b, { k: 'story', other: this.w.name(a) });
  }

  // ---- votes and ejections ----

  /** Impostors rarely vote each other out, and often help vote out someone innocent. */
  votes(r: VoteResults): void {
    if (!r.votes) return;
    const n = ++this.statements;
    for (const [by, who] of Object.entries(r.votes)) {
      if (who === 'skip' || by === who || !this.judge.ids.includes(by) || !this.judge.ids.includes(who)) continue;
      this.judge.note(`vote:${n}:${by}`, (imp) => (imp(by) ? (imp(who) ? 0.45 : 0.85) : imp(who) ? 1 : 0.75));
      this.because(`vote:${n}:${by}`, by, { k: 'wrongVote', victim: this.w.name(who) });
    }
  }

  /** The ship told everyone what they were. */
  ejected(id: string, impostor: boolean): void {
    this.judge.settle(id, impostor);
  }

  /** What the player count gives away: if there were any more impostors left, the game would be over. */
  count(): void {
    const { w, judge } = this;
    // Someone whose connection dropped for a moment is still in it. Whoever left for good counts as dead.
    const alive = w.pub!.players.filter((p) => !p.dead).map((p) => p.id);
    const most = Math.floor((alive.length - 1) / 2);
    judge.note('count', (imp) => {
      const n = alive.filter(imp).length;
      return n >= 1 && n <= most ? 1 : 1e-6;
    });
    for (const p of w.pub!.players) {
      // Dead without being voted out: an impostor got them.
      if (p.dead && !p.disconnected && !this.out.has(p.id) && judge.ids.includes(p.id) && !this.known.has(`dead:${p.id}`)) {
        this.known.add(`dead:${p.id}`);
        judge.settle(p.id, false);
      }
    }
  }
  /** Voted out (whatever they turned out to be). */
  readonly out = new Set<string>();

  // ---- reading it back ----

  p(id: string): number {
    return this.judge.p(id);
  }

  /** What speaks against someone, strongest first. */
  reasons(id: string): readonly { why: Reason; key: string; weight: number }[] {
    // Asked for again and again during a meeting, and mostly nothing has changed.
    if (this.sortedAt !== this.judge.version) {
      this.sorted.clear();
      this.sortedAt = this.judge.version;
    }
    const known = this.sorted.get(id);
    if (known) return known;
    const out: { why: Reason; key: string; weight: number }[] = [];
    for (const [key, m] of this.why) {
      const why = m.get(id);
      if (!why || !this.judge.has(key)) continue;
      // Nobody "still thinks so" from beyond the grave.
      if (why.k === 'accused' && !why.saw && this.w.player(key.split(':')[2])?.dead) continue;
      const weight = this.judge.weight(key, id);
      if (weight > 0.15) out.push({ why, key, weight });
    }
    out.sort((a, b) => b.weight - a.weight);
    this.sorted.set(id, out);
    return out;
  }
  private readonly sorted = new Map<string, { why: Reason; key: string; weight: number }[]>();
  private sortedAt = -1;
}
