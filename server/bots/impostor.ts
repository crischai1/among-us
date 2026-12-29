import { USE_RANGE } from '../../shared/constants';
import { dist, pointInRect } from '../../shared/geom';
import { pick } from '../../shared/rng';
import { TASK_DEFS } from '../../shared/rules/tasks';
import type { SabotageKind, TaskType } from '../../shared/types';
import type { BotBrain } from './BotBrain';
import { pointGoal } from './nav';
import { ventRoutes, VentTrip } from './vents';
import type { BotWorld, Seen, SeenBody } from './world';

export interface Act {
  stationId: string;
  /** When we've stood there long enough (0 = still walking). */
  until: number;
  range: number;
}

/** Start sizing people up this long before the kill is ready. */
const STALK_EARLY_MS = 7000;

/**
 * The impostor half of a bot: fakes tasks, picks off people who are alone,
 * gets away from the body and times sabotage around it. Knows only its
 * teammates (as the game tells it) and whoever it can see or has seen.
 */
export class ImpostorPlay {
  /** Rooms we killed in this round. */
  killRooms: string[] = [];
  protected act: Act | null = null;
  protected faked = new Set<string>();
  protected prey: { id: string; since: number; x: number; y: number; gap: number } | null = null;
  protected nextPlan = 0;
  protected restUntil = 0;
  protected strike: { eid: number; at: number } | null = null;
  protected chances = new Map<string, { until: number; go: boolean }>();
  /** Nerves: time after the cooldown before going hunting again. */
  protected readyAt = 0;
  protected trip: VentTrip | null = null;
  protected selfReport: { body: SeenBody; at: number } | null = null;
  protected killedAt = -Infinity;
  protected sabAt = 0;
  protected sabCheck = 0;
  protected shiftCheck = 0;

  constructor(
    protected readonly b: BotBrain,
    protected readonly w: BotWorld,
  ) {}

  newRound(now: number): void {
    this.killRooms = [];
    this.act = null;
    this.prey = null;
    this.strike = null;
    this.trip = null;
    this.selfReport = null;
    this.chances.clear();
    this.sabAt = 0;
    this.killedAt = -Infinity;
    // Not while everyone's still standing around together.
    this.readyAt = now + 12_000 + this.nerve() * 1.5;
  }

  protected nerve(): number {
    return (1 - this.b.me.bold * 0.4) * Math.max(0.1, 1 - this.urgency() * 1.4) * (8000 + this.b.rng() * 32_000);
  }

  tick(now: number): void {
    const { b, w } = this;
    if (this.trip) {
      if (this.trip.tick(b, now)) return;
      this.trip = null;
    }
    this.sabotage(now);
    if (w.priv!.venting) {
      b.send({ t: 'vent', action: 'exit' });
      return;
    }
    if (!w.alive) return this.blend(now);
    this.confirmKill(now);
    if (this.selfReport) {
      if (b.reportTick(this.selfReport.body, now, this.selfReport.at)) return;
      this.selfReport = null;
    }
    this.shapeshift(now);
    const seen = w.visible(now);
    if (now >= w.priv!.killReadyAt && this.tryKill(seen, now)) return;
    if (now >= w.priv!.killReadyAt - STALK_EARLY_MS && now >= this.restUntil && this.hunt(seen, now)) return;
    this.blend(now);
  }

  // ---- reading the room ----

  protected crewLeft(): number {
    return this.w.others().filter((p) => !this.w.isMate(p.id) && !this.b.mem.dead.has(p.id)).length;
  }
  protected impostorsLeft(): number {
    return 1 + this.w.others().filter((p) => this.w.isMate(p.id)).length;
  }

  /** 0-1: many more kills needed, or the crew nearly done with tasks. */
  protected urgency(): number {
    if (!this.w.pub) return 0;
    const need = this.crewLeft() - this.impostorsLeft();
    return Math.max(0, Math.min(1, Math.max(0, need - 4) * 0.3 + (this.w.pub.taskBar ?? 0.4) * 0.4));
  }

  /** How many crewmates would (or might) see something happen at (x, y). */
  protected exposure(seen: Seen[], preyId: string, x: number, y: number, now: number): number {
    const { b, w } = this;
    const sight = w.crewVision(now);
    let n = 0;
    for (const o of seen) {
      if (o.mate || o.id === preyId) continue;
      const d = dist(o.x, o.y, x, y);
      // In the heat of the moment, someone at the edge of the screen gets missed.
      if (dist(o.x, o.y, w.x, w.y) > 170 && this.overlooks(o.id, now)) continue;
      if (d <= sight && w.clearSight(o.x, o.y, x, y)) n++;
      // Just out of their sight, but they'd walk right into it.
      else if (d < sight + 80) n += 0.25;
    }
    // People who were here a second ago and may be round the corner.
    for (const [id, l] of b.mem.last) {
      if (id === preyId || w.isMate(id) || seen.some((o) => o.id === id) || b.mem.dead.has(id)) continue;
      if (now - l.at < 3000 && dist(l.x, l.y, x, y) < 330) n += 0.35;
    }
    // The red light on a camera means somebody's watching.
    if (w.pub!.camsInUse && w.map.cameras.some((c) => pointInRect(x, y, c.view))) n += 0.7;
    return n;
  }

  protected overlooked = new Map<string, { until: number; miss: boolean }>();
  protected overlooks(id: string, now: number): boolean {
    let o = this.overlooked.get(id);
    if (!o || now > o.until) this.overlooked.set(id, (o = { until: now + 5000, miss: this.b.rng() < 0.12 + this.b.me.bold * 0.1 }));
    return o.miss;
  }

  // ---- killing ----

  protected tryKill(seen: Seen[], now: number): boolean {
    const { b, w } = this;
    const reach = w.killRange - 10;
    let best: { s: Seen; risk: number } | null = null;
    const winning = this.crewLeft() - 1 <= this.impostorsLeft();
    for (const s of seen) {
      if (s.mate || dist(s.x, s.y, w.x, w.y) > reach || !w.clearSight(w.x, w.y, s.x, s.y)) continue;
      const risk = winning ? 0 : this.exposure(seen, s.id, s.x, s.y, now);
      if (best && best.risk <= risk) continue;
      if (now < this.readyAt && !winning) continue;
      if (risk < 0.3 || this.chance(s, risk, seen, now)) best = { s, risk };
    }
    if (!best) {
      this.strike = null;
      return false;
    }
    if (this.strike?.eid !== best.s.eid) this.strike = { eid: best.s.eid, at: now + 120 + b.rng() * 480 + (1 - b.me.bold) * 350 };
    if (now < this.strike.at) {
      // Stay on them until the moment comes.
      b.go(pointGoal(`strike:${Math.round(best.s.x / 40)}:${Math.round(best.s.y / 40)}`, best.s.x, best.s.y, 40), now);
      return true;
    }
    this.trap(now);
    this.victim = { id: best.s.id, x: best.s.x, y: best.s.y, at: now };
    b.send({ t: 'kill', target: best.s.eid });
    this.strike = null;
    return true;
  }
  protected victim: { id: string; x: number; y: number; at: number } | null = null;

  /** A riskier kill: decide once per opportunity, not every tick. */
  protected chance(s: Seen, risk: number, seen: Seen[], now: number): boolean {
    const { b, w } = this;
    const key = `${s.id}:${risk < 1 ? 'maybe' : Math.floor(risk)}`;
    let c = this.chances.get(key);
    if (!c || now > c.until) {
      let p = 0;
      if (risk < 1) p = 0.35 + b.me.bold * 0.3 + this.urgency() * 0.3;
      else if (risk < 2) {
        // One witness: fine if a partner can take care of them at the same time.
        const other = seen.find((o) => !o.mate && o.id !== s.id);
        const partner = other && seen.some((o) => o.mate && dist(o.x, o.y, other.x, other.y) < w.killRange);
        p = partner ? 0.7 : 0.02 + b.me.bold * 0.1 + this.urgency() * 0.1 + (this.crewLeft() <= this.impostorsLeft() + 2 ? 0.12 : 0);
      }
      this.chances.set(key, (c = { until: now + 6000, go: b.rng() < p }));
    }
    return c.go;
  }

  /** Shut the doors on a victim who's alone in a room with us. */
  protected trap(now: number): void {
    const { b, w } = this;
    const room = w.map.roomAt(w.x, w.y);
    if (!room || w.map.def.manualDoors || !w.map.def.doors.some((d) => d.room === room && !d.auto)) return;
    if (now < (w.priv!.doorReadyAt[room] ?? 0) || b.rng() > 0.3) return;
    b.send({ t: 'sabotage', kind: 'doors', room });
  }

  /** The kill went through if we're now standing where they were. */
  protected confirmKill(now: number): void {
    const v = this.victim;
    if (!v) return;
    const { b, w } = this;
    const body = w.bodies(now).find((x) => x.victim === v.id && now - x.at < 1500);
    // A shapeshifted victim leaves a body that isn't who they looked like.
    const any = body ?? w.bodies(now).find((x) => now - x.at < 400 && dist(x.x, x.y, w.x, w.y) < 30);
    if (!any) {
      if (now - v.at > 400) this.victim = null;
      return;
    }
    this.victim = null;
    b.mem.myKills.add(any.victim);
    b.mem.dead.add(any.victim);
    const room = w.placeId(any.x, any.y);
    this.killRooms.push(room);
    this.killedAt = now;
    this.readyAt = w.priv!.killReadyAt + this.nerve();
    this.prey = null;
    this.act = null;
    b.dropWork();
    b.mover.clear();
    this.getAway(any, now);
  }

  protected getAway(body: SeenBody, now: number): void {
    const { b, w } = this;
    const seen = w.visible(now).filter((s) => !s.mate);
    const company = seen.length > 0;
    // "Finding" the body ourselves: best when someone's about to walk in anyway.
    if (b.rng() < (company ? 0.3 : 0.05 + b.me.bold * 0.1)) {
      this.selfReport = { body, at: now + 700 + b.rng() * (company ? 900 : 3000) };
      return;
    }
    if (!company) {
      const vents = [...w.map.vents.values()].map((v) => ({ v, d: w.walk(w.x, w.y, `vent:${v.id}`, v.x, v.y) })).filter((o) => o.d < 330 && o.v.links.length).sort((p, q) => p.d - q.d);
      if (vents.length && b.rng() < 0.6) {
        const routes = [...ventRoutes(w, vents[0].v.id)].filter(([id]) => {
          const o = w.map.vents.get(id)!;
          return dist(o.x, o.y, body.x, body.y) > 380;
        });
        if (routes.length) {
          this.trip = new VentTrip(vents[0].v, [...pick(b.rng, routes)[1]], now, true, 9000);
          return;
        }
      }
    }
    this.leave(body, now);
  }

  /** Head for a pretend task well away from here. */
  protected leave(from: { x: number; y: number }, now: number): void {
    const { b, w } = this;
    const far = this.spots().filter((id) => {
      const d = w.toStation(from.x, from.y, id);
      return d > 650 && d < 2200;
    });
    if (far.length) this.act = { stationId: pick(b.rng, far), until: 0, range: USE_RANGE - b.rng() * 24 };
    this.restUntil = Math.max(this.restUntil, now + 6000);
  }

  // ---- hunting ----

  protected hunt(seen: Seen[], now: number): boolean {
    const { b, w } = this;
    // Commit to a plan for a moment instead of dithering between two people.
    if (this.prey && now < this.nextPlan) {
      const p = this.prey;
      const s = seen.find((o) => o.id === p.id);
      if (s) [p.x, p.y] = [s.x, s.y];
      b.go(pointGoal(`hunt:${p.id}:${p.gap}:${Math.round(p.x / 60)}:${Math.round(p.y / 60)}`, p.x, p.y, p.gap), now);
      return true;
    }
    this.nextPlan = now + 500 + b.rng() * 400;
    const mem = b.mem;
    let best: { id: string; x: number; y: number; at: number; alone: boolean; score: number } | null = null;
    for (const p of w.others()) {
      if (w.isMate(p.id) || mem.dead.has(p.id)) continue;
      const s = seen.find((o) => o.id === p.id);
      const l = mem.last.get(p.id);
      if (!s && (!l || now - l.at > 14_000)) continue;
      const [x, y, at] = s ? [s.x, s.y, now] : [l!.x, l!.y, l!.at];
      // Been there, they're gone.
      if (!s && dist(x, y, w.x, w.y) < 60) continue;
      const risk = s ? this.exposure(seen, p.id, x, y, now) : l!.company;
      const d = dist(w.x, w.y, x, y) * 1.25;
      const partner = seen.some((o) => o.mate && dist(o.x, o.y, x, y) < 220);
      let score = 1000 - d * 0.9 - risk * 450 - (now - at) * 0.03 - (partner ? 250 : 0);
      if (this.prey?.id === p.id) score += 200;
      if (!best || score > best.score) best = { id: p.id, x, y, at, alone: risk < 0.5, score };
    }
    if (!best || best.score < 150) {
      this.prey = null;
      return false;
    }
    const since = this.prey?.id === best.id ? this.prey.since : now;
    // Trailing one person forever looks terrible.
    if (now - since > 11_000 + b.me.bold * 9000) {
      this.prey = null;
      this.restUntil = now + (3000 + b.rng() * 6000) * (1 - this.urgency() * 0.7);
      return false;
    }
    this.act = null;
    const soon = now >= Math.max(w.priv!.killReadyAt, this.readyAt) - 1200;
    const gap = best.alone && soon ? Math.max(30, w.killRange * 0.55) : 165;
    this.prey = { id: best.id, since, x: best.x, y: best.y, gap };
    return this.hunt(seen, now);
  }

  // ---- shapeshifting ----

  protected shapeshift(now: number): void {
    const { b, w } = this;
    const s = w.priv!.shift;
    if (!s || now < this.shiftCheck) return;
    this.shiftCheck = now + 700;
    const seen = w.visible(now).filter((o) => !o.mate);
    if (seen.length) return;
    if (s.as) {
      // Job done and nobody around: turn back before someone sees two of them.
      if (now - this.killedAt < 20_000 && now - this.killedAt > 1500) b.send({ t: 'revert' });
      return;
    }
    if (now < s.readyAt || now < w.priv!.killReadyAt - 5000 || now - this.killedAt < 8000) return;
    // Someone we haven't seen near here, so they won't walk in on their double.
    const looks = w.others().filter((p) => !w.isMate(p.id) && !b.mem.dead.has(p.id)).filter((p) => {
      const l = b.mem.last.get(p.id);
      return !l || now - l.at > 5000 || dist(l.x, l.y, w.x, w.y) > 600;
    });
    if (looks.length && b.rng() < 0.5) b.send({ t: 'shapeshift', target: pick(b.rng, looks).id });
  }

  // ---- sabotage ----

  protected sabotage(now: number): void {
    const { b, w } = this;
    if (now < this.sabCheck) return;
    this.sabCheck = now + 900 + b.rng() * 400;
    this.lockUp(now);
    if (w.pub!.sabotage) {
      this.sabAt = 0;
      return;
    }
    const ready = w.priv!.sabotageReadyAt;
    if (now < ready) return;
    if (!this.sabAt) this.sabAt = now + (4000 + b.rng() * 24_000) * (1 - this.urgency() * 0.6);
    const kinds = [...w.map.sabotages.keys()];
    if (!kinds.length) return;
    const near = w.visible(now).filter((s) => !s.mate).length;
    const bar = w.pub!.taskBar ?? 0;
    const killSoon = now >= w.priv!.killReadyAt - 5000;
    const w8: Record<SabotageKind, number> = { lights: 2, comms: 1.2, reactor: 1.5, o2: 1.5 };
    let push = 0;
    if (now - this.killedAt < 12_000) {
      // Pull people away from the body.
      push = 0.3;
      w8.reactor = w8.o2 = 4;
    } else if (w.alive && killSoon && near >= 1) {
      // Darkness hides a kill.
      push = 0.1;
      w8.lights = 6;
    }
    if (bar > 0.6) {
      // They're about to win on tasks: buy time.
      push = Math.max(push, (bar - 0.55) * 0.6);
      w8.comms += 3;
      w8.reactor += 2;
      w8.o2 += 2;
    }
    if (now < this.sabAt && b.rng() > push) return;
    this.sabAt = 0;
    let r = b.rng() * kinds.reduce((s, k) => s + w8[k], 0);
    const kind = kinds.find((k) => (r -= w8[k]) <= 0) ?? kinds[0];
    b.send({ t: 'sabotage', kind });
  }

  /** On the way out, shut the doors behind us so the body keeps. */
  protected lockUp(now: number): void {
    const { b, w } = this;
    const room = this.killRooms[this.killRooms.length - 1];
    if (!room || !w.alive || now - this.killedAt > 15_000 || now < (w.priv!.doorReadyAt[room] ?? 0)) return;
    if (!w.map.def.doors.some((d) => d.room === room && !d.auto) || w.map.roomAt(w.x, w.y) === room) return;
    if (b.rng() < 0.5) b.send({ t: 'sabotage', kind: 'doors', room });
  }

  // ---- bodies someone else left ----

  onBodies(found: SeenBody[], now: number): void {
    const { b, w } = this;
    if (this.selfReport || w.priv!.venting) return;
    const body = found[0];
    const seen = w.visible(now);
    const mateThere = seen.some((s) => s.mate && dist(s.x, s.y, body.x, body.y) < 300);
    const crewThere = seen.some((s) => !s.mate);
    if (b.rng() < (mateThere ? 0.08 : crewThere ? 0.55 : 0.25)) this.selfReport = { body, at: now + b.me.reaction + 300 + b.rng() * 1200 };
    else this.leave(body, now);
  }

  // ---- blending in ----

  /** Places it makes sense to stand and look busy: our own list, then anything else on the map. */
  protected spots(): string[] {
    const { w } = this;
    const mine = w.priv!.tasks.map((t) => t.stationId).filter((id) => w.map.stations.has(id));
    const all = w.map.def.tasks.map((r) => r.steps[0][0]).filter((id) => w.map.stations.has(id));
    return [...new Set([...mine, ...all])];
  }

  /** How many tasks bring people near this spot (anyone who knows the map knows this). */
  protected traffic(id: string): number {
    let n = this.busy.get(id);
    if (n === undefined) {
      const st = this.w.map.stations.get(id)!;
      n = this.w.taskSpots.filter((o) => dist(o.st.x, o.st.y, st.x, st.y) < 380).length;
      this.busy.set(id, n);
    }
    return n;
  }
  protected busy = new Map<string, number>();

  protected nextAct(now: number): Act | null {
    const { b, w } = this;
    let ids = this.spots().filter((id) => !this.faked.has(id));
    if (ids.length < 3) {
      this.faked.clear();
      ids = this.spots();
    }
    if (!ids.length) return null;
    const s = w.pub!.sabotage;
    const hunting = now >= w.priv!.killReadyAt - 8000;
    // Make a show of going to fix it, some of the time.
    // When hunting, that's also where people will be walking to.
    if (s && b.rng() < (hunting ? 0.55 : 0.4)) return { stationId: pick(b.rng, s.stations), until: 0, range: USE_RANGE + b.rng() * 40 };
    const own = new Set(w.priv!.tasks.map((t) => t.stationId));
    const score = (id: string) => {
      const st = w.map.stations.get(id)!;
      let c = w.toStation(w.x, w.y, id) * (0.7 + b.rng() * 0.6) - (own.has(id) ? 250 : 0);
      if (hunting) {
        // Go where people were, not where nobody ever is.
        for (const [pid, l] of b.mem.last) {
          if (w.isMate(pid) || b.mem.dead.has(pid) || dist(l.x, l.y, st.x, st.y) > 450) continue;
          c -= 500 * Math.max(0, 1 - (now - l.at) / 50_000) * (l.company ? 0.6 : 1);
        }
        c -= this.traffic(id) * 90;
      }
      for (const [pid, l] of b.mem.last) if (w.isMate(pid) && now - l.at < 6000 && dist(l.x, l.y, st.x, st.y) < 350) c += 300;
      return c;
    };
    const stationId = ids.map((id) => ({ id, c: score(id) })).reduce((p, q) => (q.c < p.c ? q : p)).id;
    return { stationId, until: 0, range: USE_RANGE - b.rng() * 24 };
  }

  /** Walk between pretend tasks and stand at each for about as long as it would take. */
  protected blend(now: number): void {
    const { b, w } = this;
    this.act ??= this.nextAct(now);
    const a = this.act;
    if (!a) return void b.go(pointGoal('home', w.map.def.spawn.x, w.map.def.spawn.y, 120, 'spawn'), now);
    const st = w.map.stations.get(a.stationId)!;
    if (!a.until) {
      if (b.go(w.stationGoal(st, a.range), now)) return;
      if (w.reach(st) > a.range) {
        if (a.range < USE_RANGE) a.range = USE_RANGE;
        else {
          this.faked.add(a.stationId);
          this.act = null;
        }
        return;
      }
      const def = TASK_DEFS[st.kind as TaskType];
      if (def) b.lastTask = { name: def.name, room: st.room };
      // Nobody here to put on a show for.
      const prowling = now >= Math.max(w.priv!.killReadyAt - 3000, this.readyAt) && !w.visible(now).some((o) => !o.mate);
      if (prowling) a.until = now + 300 + b.rng() * 1400;
      else a.until = now + (def?.minMs[0] ?? 1500) + (1400 + b.rng() * 3400) * b.me.pace;
      return;
    }
    if (now < a.until) return;
    this.faked.add(a.stationId);
    this.act = null;
  }
}
