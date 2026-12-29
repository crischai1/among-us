import { BUTTON_RANGE, DOOR_USE_RANGE, REPORT_RANGE, USE_RANGE } from '../../shared/constants';
import { dist, segDist } from '../../shared/geom';
import { roomLabel } from '../../shared/map';
import { stationDistance } from '../../shared/map/build';
import type { StationDef } from '../../shared/map/types';
import type { ClientMessage, ServerMessage } from '../../shared/protocol';
import { makeRng, pick, type Rng } from '../../shared/rng';
import type { GameSettings } from '../../shared/settings';
import { TASK_DEFS, taskReady } from '../../shared/rules/tasks';
import type { Phase, SabotageState, TaskView } from '../../shared/types';
import { ImpostorPlay } from './impostor';
import { MeetingMind, type Context } from './meeting';
import { Memory, type Proof } from './memory';
import { Mover } from './mover';
import { pointGoal, type Goal } from './nav';
import { makePersona, type Persona } from './persona';
import { VentTrip } from './vents';
import { BotWorld, type SeenBody } from './world';

export { BOT_NAMES } from './persona';

export type Send = (msg: ClientMessage) => void;

type Work =
  | { kind: 'task'; stationId: string; openedAt: number; doneAt: number }
  | { kind: 'fix'; stationId: string; openedAt: number; nextAt: number; sent: boolean };

/** The impostor half of a bot, as far as the rest of it cares. */
export type ImpostorSide = Pick<ImpostorPlay, 'killRooms' | 'newRound' | 'tick' | 'onBodies'>;
/** One bot's side of one meeting. */
export type Mind = Pick<MeetingMind, 'tick' | 'hear' | 'close' | 'learn'>;

/** How long to wait for the server to open a panel before giving up on it. */
const OPEN_TIMEOUT = 600;

/**
 * Drives one bot. It gets the messages a browser would get and answers with the
 * messages a browser would send, so the server checks everything it does and it
 * only ever knows what a person in its seat would (see BotWorld).
 */
export class BotBrain {
  readonly rng: Rng;
  readonly me: Persona;
  w: BotWorld | null = null;
  mem = new Memory();
  mover: Mover;
  send: Send = () => {};
  private seq = 0;
  protected impostor!: ImpostorSide;
  protected mind: Mind | null = null;
  protected phase: Phase | null = null;
  protected busyUntil = 0;
  protected lastLook = 0;
  protected work: Work | null = null;
  /** Station of the task we're heading for. */
  protected target: string | null = null;
  protected targetRange = USE_RANGE;
  protected skip = new Map<string, number>();
  /** Last thing we were doing, for meetings. */
  lastTask: { name: string; room: string } | null = null;
  protected report: { body: SeenBody; at: number } | null = null;
  protected reportedFrom: string | null = null;
  protected response: { key: number; joinAt: number; station: string | null; pickedAt: number } | null = null;
  protected idle: { goal: Goal; until: number; follow: string | null; console: 'cams' | null; stoodSince: number } | null = null;
  /** No tagging along until then. */
  protected aloneUntil = 0;
  protected trip: VentTrip | null = null;
  protected tripRolledFor: string | null = null;
  protected nextVitals = 0;
  protected vitalsOpenAt = 0;
  protected fleeUntil = 0;
  protected impostorsLeft = 1;
  protected learned = false;

  constructor(seed: number) {
    this.rng = makeRng(seed);
    this.me = makePersona(this.rng);
    this.mover = new Mover(this.rng);
  }

  /** A new match starts: forget the last one (but stay the same character). */
  begin(selfId: string, settings: GameSettings, players: number): void {
    const next = new (this.constructor as new (seed: number) => BotBrain)(0);
    const { rng, me } = this;
    Object.assign(this, next, { rng, me, mover: new Mover(rng) });
    this.w = new BotWorld(selfId, settings);
    this.setUp(this.w);
    this.impostorsLeft = Math.min(settings.impostors, players <= 6 ? 1 : players <= 8 ? 2 : 3);
  }

  /** Make the parts that differ between bot levels. */
  protected setUp(w: BotWorld): void {
    this.impostor = new ImpostorPlay(this, w);
  }
  protected newMind(w: BotWorld, ctx: Context, now: number): Mind {
    return new MeetingMind(w, this.mem, this.me, ctx, this.rng, now);
  }

  /** What the server sends this player. */
  onMessage(msg: ServerMessage, now: number): void {
    if (!this.w) return;
    this.w.onMessage(msg);
    if (msg.t !== 'ev') return;
    if (msg.ev.k === 'vent') this.mem.puff(msg.ev.x, msg.ev.y);
    else if (msg.ev.k === 'chat' && msg.ev.channel === 'meeting') this.mind?.hear(msg.ev.fromId, msg.ev.name, msg.ev.text, now);
  }

  tick(now: number, send: Send): void {
    const w = this.w;
    if (!w?.ready) return;
    this.send = send;
    if (w.pub!.phase !== this.phase) this.onPhase(w, now);
    if (this.phase === 'meeting') return this.mind?.tick(now, send);
    if (this.phase === 'reveal') w.nav.warmUp(now, USE_RANGE);
    if (this.phase !== 'playing') return;
    // Follow a moving target closely, but only take stock of the scene a few times a second.
    if (now - this.lastLook >= 140) {
      this.lastLook = now;
      this.look(w, now);
    }
    this.openDoors(w);
    if (w.impostor) return this.impostor.tick(now);
    if (now < this.busyUntil && !this.report) return;
    this.crewTick(w, now);
  }

  // ---- shared with the impostor half ----

  /** One step toward a goal. False once there (or if there's no way). */
  go(goal: Goal, now: number): boolean {
    const inp = this.mover.step(this.w!, this.w!.walker, goal, now);
    if (!inp) return false;
    if (inp[0] || inp[1]) this.send({ t: 'input', seq: ++this.seq, dx: inp[0], dy: inp[1] });
    return true;
  }

  wait(now: number, lo: number, hi: number): void {
    this.busyUntil = now + (lo + this.rng() * (hi - lo)) * this.me.pace;
  }

  /** Lose track of what we were doing (attacked, teleported, meeting). */
  dropWork(): void {
    if (this.w?.priv?.openStation) this.send({ t: 'taskClose' });
    this.work = null;
    this.target = null;
    this.idle = null;
  }

  // ---- phases ----

  protected onPhase(w: BotWorld, now: number): void {
    const phase = w.pub!.phase;
    this.phase = phase;
    if (phase === 'playing') {
      this.mover.clear();
      this.work = null;
      this.target = null;
      this.report = null;
      this.reportedFrom = null;
      this.idle = null;
      this.trip = null;
      this.response = null;
      this.fleeUntil = 0;
      this.nextVitals = now + 12_000 + this.rng() * 15_000;
      if (this.mind) {
        this.mind.close();
        this.mind = null;
      }
      this.mem.newRound(now);
      this.impostor.newRound(now);
      this.busyUntil = now + 300 + this.rng() * 1900;
    } else if (phase === 'meeting' && w.pub!.meeting) {
      this.mind = this.newMind(w, {
        task: this.lastTask,
        bodyRoom: this.reportedFrom,
        killRooms: this.impostor.killRooms,
        impostorsLeft: this.impostorsLeft,
        oldProofs: new Set(this.oldProofs),
      }, now);
      for (const p of this.mem.proofs) this.oldProofs.add(p);
      this.learned = false;
    } else if (phase === 'ejection' && !this.learned) {
      this.learned = true;
      const id = w.pub!.ejection?.ejectedId;
      if (id && w.settings.confirmEjects) {
        const wasImpostor = !/ was not /.test(w.pub!.ejection!.text);
        if (wasImpostor) this.impostorsLeft = Math.max(1, this.impostorsLeft - 1);
        this.mind?.learn(id, wasImpostor);
      }
    }
  }
  protected oldProofs = new Set<Proof>();

  // ---- seeing ----

  protected look(w: BotWorld, now: number): void {
    const busy = !!w.priv!.openStation;
    const found = this.mem.observe(w, now, busy ? 0.45 : 0.92, this.rng);
    if (w.priv!.vitals && w.alive) {
      for (const v of w.priv!.vitals) {
        if (v.state !== 'dead' || w.player(v.id)?.dead || this.mem.dead.has(v.id)) continue;
        this.mem.dead.add(v.id);
        this.mem.vitals.set(v.id, now);
      }
    }
    if (!found.length || !w.alive) return;
    if (w.impostor) return this.impostor.onBodies(found, now);
    if (this.report) return;
    const body = found[0];
    // Heads down in a task it takes a moment longer to notice.
    this.report = { body, at: now + this.me.reaction + (busy ? 700 : 100) + this.rng() * 700 };
  }

  /** Polus: flip the switches of shut doors we come up against. */
  protected openDoors(w: BotWorld): void {
    if (!w.map.def.manualDoors || !w.alive || w.priv!.venting) return;
    for (const id of w.closedDoors) {
      const d = w.map.doors.get(id);
      if (d && !d.auto && segDist(w.x, w.y, d.seg) < DOOR_USE_RANGE) this.send({ t: 'openDoor', doorId: id });
    }
  }

  /** Close enough to tell that it isn't there any more. */
  protected bodyGone(w: BotWorld, body: SeenBody, now: number): boolean {
    void now;
    return !w.snap!.bodies.some((b) => b[0] === body.id) && dist(w.x, w.y, body.x, body.y) < REPORT_RANGE;
  }

  /** Walk over and report. Returns false when it's not ours to report any more. */
  reportTick(body: SeenBody, now: number, readyAt: number): boolean {
    const w = this.w!;
    if (this.bodyGone(w, body, now)) return false;
    if (dist(w.x, w.y, body.x, body.y) <= REPORT_RANGE - 8 && w.clearSight(w.x, w.y, body.x, body.y)) {
      if (now >= readyAt) {
        this.reportedFrom = w.placeId(body.x, body.y);
        this.send({ t: 'report', bodyId: body.id });
      }
      return true;
    }
    if (now < readyAt) return true;
    return this.go(pointGoal(`body:${body.id}`, body.x, body.y, REPORT_RANGE - 20), now);
  }

  // ---- crew ----

  protected crewTick(w: BotWorld, now: number): void {
    if (this.trip) {
      if (this.trip.tick(this, now)) return;
      this.trip = null;
    }
    if (this.report && w.alive) {
      if (now >= this.report.at && w.priv!.openStation) {
        this.dropWork();
        return;
      }
      if (now < this.report.at && w.priv!.openStation) return;
      if (this.reportTick(this.report.body, now, this.report.at)) return;
      this.report = null;
    }
    if (this.work && this.workTick(w, now)) return;
    if (w.alive) {
      if (this.vitalsTick(w, now)) return;
      if (w.pub!.sabotage && this.respondTick(w, w.pub!.sabotage, now)) return;
      if (this.buttonTick(w, now)) return;
      if (this.fleeTick(w, now)) return;
    }
    if (this.taskTick(w, now)) return;
    this.idleTick(w, now);
  }

  /** Keep working an open panel. Returns true while busy. */
  protected workTick(w: BotWorld, now: number): boolean {
    const p = this.work!;
    const stop = () => {
      this.work = null;
      this.target = null;
      return false;
    };
    if (w.priv!.openStation !== p.stationId) {
      if (now - p.openedAt < OPEN_TIMEOUT && p.openedAt === this.openedAt) return true;
      // It never opened: leave it alone for a while. If it closed later, the step is done.
      if (now - p.openedAt < OPEN_TIMEOUT + 400) this.skip.set(p.stationId, now + 20_000);
      return stop();
    }
    this.openedAt = 0;
    const s = w.pub!.sabotage;
    if (p.kind === 'task') {
      if (now >= p.doneAt) {
        this.send({ t: 'taskDone', stationId: p.stationId });
        stop();
        // Look around before heading off, like a person would.
        this.wait(now, w.alive ? 300 : 1000, w.alive ? 1700 : 4000);
      }
      return true;
    }
    if (!s || !s.stations.includes(p.stationId)) {
      this.send({ t: 'taskClose' });
      return stop();
    }
    if (now < p.nextAt) return true;
    switch (s.kind) {
      case 'lights': {
        const i = s.lights?.findIndex((on) => !on) ?? -1;
        if (i >= 0) this.send({ t: 'fix', kind: 'lights', stationId: p.stationId, data: i });
        p.nextAt = now + 280 + this.rng() * 500;
        return true;
      }
      case 'reactor':
        if (!p.sent) this.send({ t: 'fix', kind: 'reactor', stationId: p.stationId, data: true });
        p.sent = true;
        return true;
      case 'o2':
      case 'comms': {
        const data = s.kind === 'o2' ? w.priv!.o2Code : s.keypad ? w.priv!.commsCode?.code : 'tuned';
        if (!data) return true;
        this.send({ t: 'fix', kind: s.kind, stationId: p.stationId, data });
        this.send({ t: 'taskClose' });
        stop();
        this.wait(now, 300, 900);
        return true;
      }
    }
  }
  protected openedAt = 0;

  /** Open a station's panel and settle in. */
  protected open(id: string, work: Work, now: number): void {
    this.send({ t: 'taskOpen', stationId: id });
    this.openedAt = now;
    this.work = work;
  }

  // Sabotage

  /** Join in on a sabotage when it makes sense, without the whole crew piling on. */
  protected respondTick(w: BotWorld, s: SabotageState, now: number): boolean {
    if (this.response?.key !== s.startedAt) {
      this.response = { key: s.startedAt, joinAt: now + this.me.reaction + this.rng() * 1500, station: null, pickedAt: 0 };
      const needed = s.kind === 'reactor' || s.kind === 'o2' || s.keypad ? s.stations.length : 1;
      const mine = Math.min(...s.stations.map((id) => w.toStation(w.x, w.y, id)));
      // Whoever we saw closer to it will probably take it.
      const closer = [...this.mem.last].filter(([id, l]) => now - l.at < 15_000 && !this.mem.dead.has(id) && Math.min(...s.stations.map((st) => w.toStation(l.x, l.y, st))) < mine - 60).length;
      const sure = closer < needed ? 1 : closer < needed + 2 ? 0.45 : 0.12;
      const far = mine > 1500 ? 0.75 : 1;
      // Leave it to others at first, then go anyway if it's still broken.
      if (this.rng() > sure * far) this.response.joinAt = now + (s.endsAt ? 9000 + this.rng() * 9000 : 13_000 + this.rng() * 14_000);
    }
    const r = this.response;
    const each = s.kind === 'reactor' || s.kind === 'o2' || !!s.keypad;
    const done = s.kind === 'reactor' ? s.reactorHeld : s.panelsDone;
    const left = each ? s.stations.filter((id) => !done.includes(id)) : s.stations;
    if (!left.length) return false;
    const nearest = [...left].sort((a, b) => w.toStation(w.x, w.y, a) - w.toStation(w.x, w.y, b));
    if (s.endsAt && now < r.joinAt) {
      // Running out of time: drop everything.
      if ((w.toStation(w.x, w.y, nearest[0]) / w.speed) * 1000 + 9000 > s.endsAt - now) r.joinAt = now;
    }
    if (now < r.joinAt) return false;
    if (!r.station || !left.includes(r.station) || (each && now - r.pickedAt > 2500)) {
      r.pickedAt = now;
      let best: string | null = null;
      let bestCost = Infinity;
      for (const id of left) {
        const st = w.map.stations.get(id)!;
        let cost = w.toStation(w.x, w.y, id) + (id === r.station ? -150 : 0);
        // Someone is already standing there: take the other one.
        if (each && w.visible(now).some((o) => stationDistance(st, o.x, o.y) < USE_RANGE + 15 && dist(o.x, o.y, st.x, st.y) < dist(w.x, w.y, st.x, st.y))) cost += 900;
        if (cost < bestCost) [best, bestCost] = [id, cost];
      }
      r.station = best;
    }
    const st = w.map.stations.get(r.station!)!;
    this.idle = null;
    if (this.go(w.stationGoal(st), now)) return true;
    if (w.reach(st) > USE_RANGE) return false;
    if (w.priv!.openStation !== st.id) this.open(st.id, { kind: 'fix', stationId: st.id, openedAt: now, nextAt: now + 700 + this.rng() * 1600 * this.me.pace, sent: false }, now);
    return true;
  }

  // Emergency button

  /** Enough of a hunch to call a meeting over, with nothing better to do. */
  protected distrusts(id: string): boolean {
    return this.mem.susOf(id) >= 26;
  }

  /** Call a meeting over something solid that nobody has dealt with. */
  protected buttonTick(w: BotWorld, now: number): boolean {
    const btn = w.map.def.button;
    if (!btn || w.pub!.sabotage || w.priv!.emergencyLeft <= 0) return false;
    const eta = (w.walk(w.x, w.y, 'button', btn.x, btn.y) / w.speed) * 1000;
    if (now + eta < w.pub!.buttonReadyAt - 1500) return false;
    const living = (id: string) => !w.player(id)?.dead && !this.mem.dead.has(id);
    const solid = this.mem.proofs.some((p) => living(p.who) && (p.kind === 'kill' || this.mem.susOf(p.who) >= 60));
    // Someone died on vitals a while ago and there's still no report.
    const missing = [...this.mem.vitals.values()].some((at) => now - at > 9000);
    // Tasks done and a strong hunch: worth talking about.
    const hunch = !w.priv!.tasks.some((t) => !t.done) && !w.priv!.commsDown && this.jitter('hunch') < 0.3 + this.me.trigger * 0.5 && w.others().some((p) => living(p.id) && this.distrusts(p.id));
    if (!solid && !missing && !hunch) return false;
    if (this.go(pointGoal('button', btn.x, btn.y, BUTTON_RANGE, 'button'), now)) return true;
    if (dist(w.x, w.y, btn.x, btn.y) > BUTTON_RANGE) return false;
    this.send({ t: 'emergency' });
    return now < w.pub!.buttonReadyAt + 2000;
  }

  // Scientist

  protected vitalsTick(w: BotWorld, now: number): boolean {
    const b = w.priv!.battery;
    if (!b) return false;
    if (b.open) {
      if (now - this.vitalsOpenAt > 1400) {
        this.send({ t: 'portableVitals', open: false });
        this.nextVitals = now + 14_000 + this.rng() * 14_000;
      }
      return now - this.vitalsOpenAt < 1700;
    }
    if (now < this.nextVitals || now < b.readyAt || b.leftMs <= 0) return false;
    this.vitalsOpenAt = now;
    this.nextVitals = now + 8000;
    this.send({ t: 'portableVitals', open: true });
    return true;
  }

  // Staying alive

  /** Alone with someone we really don't trust: head back to where people are. */
  protected fleeTick(w: BotWorld, now: number): boolean {
    if (now >= this.fleeUntil) {
      const seen = w.visible(now);
      const threat = seen.length === 1 && this.mem.susOf(seen[0].id) >= 38 && dist(seen[0].x, seen[0].y, w.x, w.y) < 260;
      if (!threat) return false;
      this.fleeUntil = now + 4500;
      this.target = null;
      this.idle = null;
    }
    const safe = w.map.def.button ?? w.map.def.spawn;
    if (this.go(pointGoal('safe', safe.x, safe.y, 130, 'button'), now)) return true;
    this.fleeUntil = 0;
    return false;
  }

  /** People have died and there aren't many of us left. */
  protected danger(w: BotWorld): number {
    const total = w.pub!.players.length;
    const alive = w.others().length + 1;
    return Math.max(0, Math.min(1, ((total - alive) / total) * 1.6)) * this.me.social;
  }

  // Tasks

  /** The next task: a short walk now that also leaves a short walk to the one after. */
  protected chooseTask(w: BotWorld, todo: TaskView[], now: number): TaskView {
    const danger = this.danger(w);
    const cost = (t: TaskView): number => {
      const st = w.map.stations.get(t.stationId)!;
      let c = w.toStation(w.x, w.y, t.stationId) * (0.9 + this.jitter(t.id) * 0.35);
      const rest = todo.filter((o) => o !== t && o.stationId !== t.stationId);
      if (rest.length) c += 0.5 * Math.min(...rest.map((o) => w.toStation(st.x, st.y, o.stationId)));
      if (danger > 0.2) {
        // Go where we last saw company, and not where we saw someone we don't trust.
        let friends = 0;
        for (const [id, l] of this.mem.last) {
          if (now - l.at > 20_000 || dist(l.x, l.y, st.x, st.y) > 450) continue;
          if (this.mem.susOf(id) > 30) c += 500;
          else friends++;
        }
        if (friends) c -= 500 * danger;
      }
      return c;
    };
    return todo.map((t) => ({ t, c: cost(t) })).reduce((a, b) => (b.c < a.c ? b : a)).t;
  }
  /** Same number every time for the same thing this game, so choices don't flip-flop. */
  protected jitter(key: string): number {
    let v = this.jitters.get(key);
    if (v === undefined) this.jitters.set(key, (v = this.rng()));
    return v;
  }
  protected jitters = new Map<string, number>();

  protected taskTick(w: BotWorld, now: number): boolean {
    const todo = w.priv!.tasks.filter((t) => !t.done && taskReady(t, now) && (this.skip.get(t.stationId) ?? 0) < now && w.map.stations.has(t.stationId));
    if (!todo.length) return false;
    let t = todo.find((x) => x.stationId === this.target);
    if (!t) {
      t = this.chooseTask(w, todo, now);
      this.target = t.stationId;
      this.targetRange = USE_RANGE - this.rng() * 24;
      this.idle = null;
    }
    const st = w.map.stations.get(t.stationId)!;
    this.lastTask = { name: t.name, room: st.room };
    if (this.engineerShortcut(w, st, now)) return true;
    if (this.go(w.stationGoal(st, this.targetRange), now)) return true;
    if (w.reach(st) > USE_RANGE) {
      if (this.targetRange < USE_RANGE) this.targetRange = USE_RANGE;
      else if (this.mover.unreachable) this.skip.set(st.id, now + 30_000);
      return true;
    }
    const min = TASK_DEFS[t.type].minMs[t.step] ?? 0;
    // On top of the fastest possible: people read the panel, fumble and look up.
    const extra = w.alive ? 1800 + this.rng() * 4200 : 3000 + this.rng() * 5000;
    this.open(st.id, { kind: 'task', stationId: st.id, openedAt: now, doneAt: now + min + extra * this.me.pace }, now);
    return true;
  }

  /** Engineers: take the vents when it saves a real walk. */
  protected engineerShortcut(w: BotWorld, st: StationDef, now: number): boolean {
    if (w.priv!.role !== 'engineer' || !w.alive || this.tripRolledFor === st.id || now < w.priv!.ventReadyAt) return false;
    this.tripRolledFor = st.id;
    const direct = w.toStation(w.x, w.y, st.id);
    if (direct < 700) return false;
    this.trip = VentTrip.shortcut(w, st, direct * 0.65);
    return !!this.trip;
  }

  // Nothing left to do

  protected idleTick(w: BotWorld, now: number): void {
    let i = this.idle;
    if (w.priv!.console && (!i || now >= i.until || i.console !== w.priv!.console)) {
      this.send({ t: 'console', kind: w.priv!.console, open: false });
      this.idle = null;
      return;
    }
    if (!i || now >= i.until) {
      this.idle = i = this.pickIdle(w, now);
      this.mover.clear();
    }
    if (i.follow) {
      const l = this.mem.last.get(i.follow);
      if (!l || now - l.at > 4000 || this.mem.susOf(i.follow) > 25) {
        this.idle = null;
        return;
      }
      // Tag along without breathing down their neck.
      i.goal = pointGoal(`follow:${i.follow}:${Math.round(l.x / 70)}:${Math.round(l.y / 70)}`, l.x, l.y, 105);
    }
    if (this.go(i.goal, now)) {
      i.stoodSince = now;
      return;
    }
    if (i.follow && now - i.stoodSince > 4500) {
      // They aren't going anywhere (maybe they're following us): do something else.
      this.idle = null;
      this.aloneUntil = now + 15_000;
      return;
    }
    if (i.console) {
      if (!w.priv!.console) this.send({ t: 'console', kind: i.console, open: true });
      return;
    }
    if (!i.follow) {
      // Hang around for a bit, then move on.
      this.idle = null;
      this.wait(now, 900, 4200);
    }
  }

  protected pickIdle(w: BotWorld, now: number): NonNullable<BotBrain['idle']> {
    if (w.alive) {
      const cams = w.map.def.stations.find((s) => s.kind === 'cams');
      if (cams && !w.priv!.commsDown && this.rng() < this.me.watcher * 0.45) {
        const away = w.toStation(w.x, w.y, cams.id) / w.speed;
        return { goal: w.stationGoal(cams), until: now + away * 1000 + 9000 + this.rng() * 9000, follow: null, console: 'cams', stoodSince: now };
      }
      const pals = w.visible(now).filter((s) => this.mem.susOf(s.id) <= 12);
      if (pals.length && now >= this.aloneUntil && this.rng() < 0.25 + this.danger(w) * 0.7) {
        const pal = pals.sort((a, b) => this.mem.susOf(a.id) - this.mem.susOf(b.id))[0];
        return { goal: pointGoal('follow', pal.x, pal.y, 105), until: now + 9000 + this.rng() * 14_000, follow: pal.id, console: null, stoodSince: now };
      }
    }
    const rooms = w.map.def.rooms.filter((r) => !r.outdoor);
    // Rounds tend to go through places nearby.
    const near = [pick(this.rng, rooms), pick(this.rng, rooms), pick(this.rng, rooms)]
      .map((r) => ({ r, c: roomLabel(r) }))
      .sort((a, b) => dist(w.x, w.y, a.c.x, a.c.y) - dist(w.x, w.y, b.c.x, b.c.y));
    const { r } = near[this.rng() < 0.6 ? 0 : 1];
    const at = w.nav.middle(r);
    return { goal: pointGoal(`patrol:${r.id}:${Math.floor(now)}`, at.x, at.y, 70, `mid:${r.id}`), until: now + 40_000, follow: null, console: null, stoodSince: now };
  }
}
