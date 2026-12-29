import { USE_RANGE } from '../../../shared/constants';
import { dist } from '../../../shared/geom';
import type { SabotageKind } from '../../../shared/types';
import { ImpostorPlay, type Act } from '../impostor';
import { pointGoal } from '../nav';
import { ventRoutes, VentTrip } from '../vents';
import type { Seen, SeenBody } from '../world';
import { look, onTheWay, type Scene } from './impostor-scene';
import type { SmartMemory } from './memory';

/** How near a partner has to be to someone to take care of them. */
const PARTNER_REACH = 40;

/**
 * The impostor half of a smart bot. Weighs who'd see a kill against how badly
 * one is needed, kills together with its partner, leaves by the way that makes
 * the best story, and uses sabotage to win time or to move people about.
 */
export class SmartImpostor extends ImpostorPlay {
  /** When we first saw a body somebody else made. */
  private readonly found = new Map<string, number>();
  /** Calling in our own bodies every time gets noticed. */
  private selfReports = 0;
  /** Where we've been standing next to someone without getting anywhere, and since when. */
  private stood: { x: number; y: number; since: number } | null = null;
  private barSeen = 0;
  private barRose = 0;
  /** When to touch the light switches next. */
  private flipAt = 0;

  private get mem(): SmartMemory {
    return this.b.mem as SmartMemory;
  }

  override newRound(now: number): void {
    super.newRound(now);
    this.found.clear();
    this.stood = null;
    this.readyAt = now + 9000 + this.nerve();
  }

  override tick(now: number): void {
    const bar = this.w.pub!.taskBar ?? 0;
    if (bar > this.barSeen + 1e-6) this.barRose = now;
    this.barSeen = bar;
    super.tick(now);
  }

  // ---- reading the room ----

  protected override nerve(): number {
    return (1 - this.b.me.bold * 0.5) * Math.max(0.1, 1 - this.urgency() * 1.2) * (1500 + this.b.rng() * 13_000);
  }

  /** Kills still needed to win. */
  private need(): number {
    return this.crewLeft() - this.impostorsLeft();
  }

  /** 0-1: how badly we need a kill, from how many are left to make and how far the crew's tasks are. */
  protected override urgency(): number {
    if (!this.w.pub) return 0;
    const bar = this.w.pub.taskBar ?? 0.45;
    return Math.max(0, Math.min(1, Math.max(this.need() * 0.13 * (0.5 + bar), (bar - 0.55) * 2)));
  }

  private scene(seen: readonly Seen[], x: number, y: number, now: number, ignore: string | null = null): Scene {
    return look(this.w, this.mem, seen, x, y, now, ignore, (id) => this.overlooks(id, now));
  }

  protected override exposure(seen: Seen[], preyId: string, x: number, y: number, now: number): number {
    const s = this.scene(seen, x, y, now, preyId);
    return s.eyes.length + 1 - (1 - s.soon) * (1 - this.traces(preyId, x, y, now));
  }

  /** What people could say about us afterwards: seen in this room a moment ago, or right next to the victim. */
  private traces(preyId: string, x: number, y: number, now: number): number {
    const { w, mem } = this;
    const room = w.placeId(x, y);
    let n = 0;
    for (let i = mem.seenBy.length - 1; i >= 0; i--) {
      const g = mem.seenBy[i];
      if (now - g.at > 12_000) break;
      if (g.id === preyId || mem.dead.has(g.id) || g.room !== room) continue;
      n = Math.max(n, 0.3 * (1 - (now - g.at) / 16_000));
    }
    return n;
  }

  /** Someone who could tell on us is looking. */
  private watched(now: number): boolean {
    const { w } = this;
    const sight = w.crewVision(now);
    return w.visible(now).some((o) => !o.mate && dist(o.x, o.y, w.x, w.y) <= sight + 40);
  }

  // ---- killing ----

  /** A partner who can deal with the only witness at the same time (or who just killed, leaving this one to us). */
  private together(s: Seen, eyes: readonly Seen[], seen: readonly Seen[], now: number): boolean {
    if (eyes.length !== 1) return false;
    const { w } = this;
    // They killed a moment ago, so they can't take the other one.
    if ([...this.found.values()].some((at) => now - at < w.settings.killCooldown * 1000)) return false;
    const other = eyes[0];
    return seen.some((o) => o.mate && dist(o.x, o.y, other.x, other.y) < w.killRange + (this.need() <= 2 ? PARTNER_REACH : 0) && dist(o.x, o.y, s.x, s.y) + 20 > dist(w.x, w.y, s.x, s.y));
  }

  protected override tryKill(seen: Seen[], now: number): boolean {
    const crew = seen.filter((o) => !o.mate);
    const mate = seen.some((o) => o.mate);
    if (mate && crew.length === 1 && this.loose(now)) {
      // A partner killed in front of them: they mustn't get to tell anyone.
      this.readyAt = Math.min(this.readyAt, now);
      if (super.tryKill(seen, now)) return true;
      const c = crew[0];
      return this.b.go(pointGoal(`chase:${Math.round(c.x / 40)}:${Math.round(c.y / 40)}`, c.x, c.y, 40), now);
    }
    // Two on two won't come back, so it doesn't wait for the nerves to settle.
    if (mate && now < this.readyAt && crew.length === 2 && crew.some((c, i) => this.together(c, [crew[1 - i]], seen, now))) this.readyAt = now;
    if (now < this.balkUntil) return false;
    const was = this.strike;
    if (super.tryKill(seen, now)) return true;
    // One step closer and it's no good after all: let it go for now, or we'd
    // step back, think again, and stand there twitching.
    if (was) this.balkUntil = now + 900 + this.b.rng() * 900;
    return false;
  }
  private balkUntil = 0;

  /** A partner's kill is lying right there. */
  private loose(now: number): boolean {
    return [...this.found.values()].some((at) => now - at < 4000);
  }

  protected override chance(s: Seen, _risk: number, seen: Seen[], now: number): boolean {
    const { b, w } = this;
    const { eyes, soon: walkIn } = this.scene(seen, s.x, s.y, now, s.id);
    const soon = 1 - (1 - walkIn) * (1 - this.traces(s.id, s.x, s.y, now));
    // The only one who saw what a partner just did.
    const loose = !eyes.length && this.loose(now);
    const both = this.together(s, eyes, seen, now);
    const key = `${s.id}:${both ? 'both' : eyes.length}:${Math.floor(soon * 3)}`;
    let c = this.chances.get(key);
    if (!c || now > c.until) {
      const waited = Math.min(1, Math.max(0, now - Math.max(this.readyAt, w.priv!.killReadyAt)) / 25_000);
      const dare = 0.35 + b.me.bold * 0.3 + this.urgency() * 0.4 + waited * 0.25;
      let p = 0;
      if (loose) p = 1 - soon * 0.3;
      else if (both) p = 0.9 - soon * 0.5;
      else if (!eyes.length) p = Math.max(0, Math.min(1, (dare - soon) * 2 + 0.15));
      // One witness, who will tell: that costs as much as it gains, unless the next kill wins it or it's now or never.
      else if (eyes.length === 1) p = b.me.bold * 0.03 + (this.need() <= 2 && this.impostorsLeft() > 1 ? 0.25 : 0) + ((w.pub!.taskBar ?? 0) > 0.88 ? 0.3 : 0);
      this.chances.set(key, (c = { until: now + (eyes.length && !both ? 12_000 : 3500), go: b.rng() < p }));
    }
    return c.go;
  }

  /** Doors in someone's face, when they're about to walk in on us. */
  protected override trap(now: number): void {
    const { b, w } = this;
    const room = w.map.roomAt(w.x, w.y);
    if (!room || !w.map.def.doors.some((d) => d.room === room && !d.auto) || now < (w.priv!.doorReadyAt[room] ?? 0)) return;
    const { eyes, soon } = this.scene(w.visible(now), w.x, w.y, now);
    // One pair of eyes is the victim's.
    if (eyes.length > 1 || b.rng() > (soon > 0.2 ? 0.75 : 0.2)) return;
    b.send({ t: 'sabotage', kind: 'doors', room });
  }

  // ---- afterwards ----

  protected override getAway(body: SeenBody, now: number): void {
    const { b, w } = this;
    const seen = w.visible(now);
    const { eyes, soon } = this.scene(seen, w.x, w.y, now);
    // Someone saw it, or is about to: get our word in first. Otherwise hardly ever,
    // because a meeting costs a partner the kill they may have ready.
    const tired = 1 / (1 + this.selfReports);
    if (b.rng() < (eyes.length ? 0.5 : soon > 0.45 ? 0.35 : 0.03 + b.me.bold * 0.05) * tired) {
      this.selfReports++;
      this.selfReport = { body, at: now + 500 + b.rng() * (eyes.length ? 500 : 1800) };
      return;
    }
    if (!eyes.length) {
      const trip = this.wayOut(body, now);
      if (trip && b.rng() < 0.75) {
        this.trip = trip;
        return;
      }
    }
    this.leave(body, now);
  }

  /** A vent nearby that nobody can see, to one that comes out somewhere quiet and well away. */
  private wayOut(from: { x: number; y: number }, now: number): VentTrip | null {
    const { b, w } = this;
    const seen = w.visible(now);
    const vents = [...w.map.vents.values()].filter((v) => v.links.length).map((v) => ({ v, d: w.walk(w.x, w.y, `vent:${v.id}`, v.x, v.y) })).filter((o) => o.d < 330).sort((p, q) => p.d - q.d);
    for (const { v } of vents) {
      if (this.scene(seen, v.x, v.y, now).eyes.length) continue;
      const routes = [...ventRoutes(w, v.id)].filter(([id, hops]) => hops.length && dist(w.map.vents.get(id)!.x, w.map.vents.get(id)!.y, from.x, from.y) > 380)
        .map(([id, hops]) => ({ hops, c: this.scene(seen, w.map.vents.get(id)!.x, w.map.vents.get(id)!.y, now).soon * 3 + hops.length * 0.2 + b.rng() * 0.6 }))
        .sort((p, q) => p.c - q.c);
      if (routes.length) return new VentTrip(v, [...routes[0].hops], now, true, 9000);
    }
    return null;
  }

  /** Off to a pretend task well away from here, past nobody, and preferably where people will see us at it. */
  protected override leave(from: { x: number; y: number }, now: number): void {
    const { b, w, mem } = this;
    const cost = (id: string) => {
      const st = w.map.stations.get(id)!;
      let c = Math.abs(w.toStation(w.x, w.y, id) - 900) * 0.4 + b.rng() * 250 + onTheWay(w, mem, id, now) * 450;
      for (const [pid, l] of mem.last) if (!w.isMate(pid) && !mem.dead.has(pid) && now - l.at < 30_000 && dist(l.x, l.y, st.x, st.y) < 350) c -= 160;
      return c + (this.telling(id) ? 150 : 0);
    };
    const far = this.spots().filter((id) => {
      const d = w.toStation(from.x, from.y, id);
      return d > 500 && d < 2300;
    }).map((id) => ({ id, c: cost(id) })).sort((p, q) => p.c - q.c);
    if (far.length) this.act = { stationId: far[0].id, until: 0, range: USE_RANGE - b.rng() * 24 };
    this.restUntil = Math.max(this.restUntil, now + 5000);
  }

  override onBodies(found: SeenBody[], now: number): void {
    const { b, w } = this;
    for (const f of found) this.found.set(f.victim, now);
    if (this.selfReport || w.priv!.venting) return;
    const body = found[0];
    const seen = w.visible(now);
    const mateThere = seen.some((s) => s.mate && dist(s.x, s.y, body.x, body.y) < 300);
    const { eyes } = this.scene(seen, w.x, w.y, now);
    // A meeting would cost us the kill we have ready.
    const ready = now >= w.priv!.killReadyAt - 6000;
    if (b.rng() < (mateThere ? 0.05 : eyes.length ? 0.6 : ready ? 0.03 : 0.15)) this.selfReport = { body, at: now + b.me.reaction + 300 + b.rng() * 1200 };
    else if (!(ready && eyes.length)) this.leave(body, now);
  }

  /** On the way out, shut the doors behind us so the body keeps. */
  protected override lockUp(now: number): void {
    const { b, w } = this;
    const room = this.killRooms[this.killRooms.length - 1];
    if (!room || !w.alive || now - this.killedAt > 15_000 || now < (w.priv!.doorReadyAt[room] ?? 0)) return;
    if (!w.map.def.doors.some((d) => d.room === room && !d.auto) || w.map.roomAt(w.x, w.y) === room) return;
    if (b.rng() < 0.5) b.send({ t: 'sabotage', kind: 'doors', room });
  }

  // ---- hunting ----

  protected override hunt(seen: Seen[], now: number): boolean {
    const { w } = this;
    const was = this.prey?.id;
    if (!super.hunt(seen, now)) return false;
    // Standing right behind someone doing nothing is how people get caught.
    if (was !== this.prey?.id || !this.stood || dist(w.x, w.y, this.stood.x, this.stood.y) > 25) this.stood = { x: w.x, y: w.y, since: now };
    else if (now - this.stood.since > 1500) {
      this.prey = null;
      this.restUntil = now + 2500 + this.b.rng() * 2500;
      return false;
    }
    return true;
  }

  // ---- sabotage ----

  protected override sabotage(now: number): void {
    const { b, w } = this;
    if (now < this.sabCheck) return;
    this.sabCheck = now + 900 + b.rng() * 500;
    this.lockUp(now);
    if (w.pub!.sabotage) {
      this.sabAt = 0;
      return;
    }
    if (now < w.priv!.sabotageReadyAt) return;
    const kinds = [...w.map.sabotages.keys()];
    if (!kinds.length) return;
    // The dead have nothing else to do.
    if (!this.sabAt) this.sabAt = now + (3000 + b.rng() * 18_000) * (1 - this.urgency() * 0.7) * (w.alive ? 1 : 0.5);
    const bar = w.pub!.taskBar ?? 0.4;
    const near = w.visible(now).filter((s) => !s.mate);
    const ready = w.alive && now >= Math.max(w.priv!.killReadyAt - 3000, this.readyAt - 3000);
    const w8: Record<SabotageKind, number> = { lights: 1.5, comms: 1 + bar * 4, reactor: 1.2, o2: 1.2 };
    let push = Math.max(0, bar - 0.3) * 1.2;
    if (w.alive && now - this.killedAt < 14_000) {
      // Get everyone running somewhere that isn't here.
      push = 0.45;
      for (const k of ['reactor', 'o2'] as const) {
        const ids = w.map.sabotages.get(k)?.stations ?? [];
        w8[k] = ids.length && ids.every((id) => dist(w.map.stations.get(id)!.x, w.map.stations.get(id)!.y, w.x, w.y) > 700) ? 5 : 0.3;
      }
    } else if (ready && near.length >= 2) {
      // In the dark, two steps away is out of sight.
      push = Math.max(push, 0.25);
      w8.lights = 7;
    } else if (w.alive && this.need() <= 1) {
      // They have to split up for it, and we only need one of them.
      push = Math.max(push, 0.4);
      w8.reactor = w8.o2 = 6;
    }
    if (now < this.sabAt && b.rng() > push) return;
    this.sabAt = 0;
    let r = b.rng() * kinds.reduce((s, k) => s + w8[k], 0);
    const kind = kinds.find((k) => (r -= w8[k]) <= 0) ?? kinds[0];
    b.send({ t: 'sabotage', kind });
  }

  // ---- blending in ----

  /** With the task bar live, walking off from a one-step task without it moving gives us away. */
  private telling(stationId: string): boolean {
    return this.w.settings.taskBarUpdates === 'always' && !!this.w.taskSpots.find((s) => s.st.id === stationId)?.whole;
  }

  protected override nextAct(now: number): Act | null {
    const { b, w } = this;
    let a = super.nextAct(now);
    // With company around, a few more tries for a panel that doesn't tell on us.
    for (let i = 0; i < 3 && a && this.telling(a.stationId) && w.pub!.sabotage?.kind !== 'comms'; i++) {
      if (b.rng() < 0.15) break;
      this.faked.add(a.stationId);
      a = super.nextAct(now);
    }
    return a;
  }

  protected override blend(now: number): void {
    const { w } = this;
    const a = this.act;
    if (a?.until && now >= a.until && this.telling(a.stationId) && now < a.until + 9000 && w.pub!.sabotage?.kind !== 'comms' && this.watched(now)) {
      // Stay "busy" until the bar goes up for somebody else.
      if (now - this.barRose > 1500) return;
    }
    if (a?.until && this.mend(a, now)) return;
    super.blend(now);
  }

  /** Really fix the lights when someone's there to see it and we have nothing better to do in the dark. */
  private mend(a: Act, now: number): boolean {
    const { b, w } = this;
    const s = w.pub!.sabotage;
    if (s?.kind !== 'lights' || !s.stations.includes(a.stationId) || !this.watched(now)) return false;
    if (now > w.priv!.killReadyAt - 9000) return false;
    if (w.priv!.openStation !== a.stationId) {
      if (now < this.flipAt) return true;
      this.flipAt = now + 900 + b.rng() * 900;
      b.send({ t: 'taskOpen', stationId: a.stationId });
      return true;
    }
    if (now < this.flipAt) return true;
    this.flipAt = now + 400 + b.rng() * 700;
    const i = s.lights?.findIndex((on) => !on) ?? -1;
    if (i >= 0) b.send({ t: 'fix', kind: 'lights', stationId: a.stationId, data: i });
    return true;
  }
}
