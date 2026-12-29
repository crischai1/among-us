import { BUTTON_RANGE, DOOR_USE_RANGE, USE_RANGE } from '../../../shared/constants';
import { dist, segDist } from '../../../shared/geom';
import { stationDistance } from '../../../shared/map/build';
import type { StationDef } from '../../../shared/map/types';
import type { GameSettings } from '../../../shared/settings';
import { TASK_DEFS, taskReady } from '../../../shared/rules/tasks';
import type { SabotageState, TaskView } from '../../../shared/types';
import { BotBrain } from '../BotBrain';
import { pointGoal } from '../nav';
import type { BotWorld, Seen, SeenBody } from '../world';
import { SmartMover } from './crew-mover';
import { nextTask, walkTo } from './crew-route';
import type { SmartMemory } from './memory';

const TUNE = {
  /** ms: how much a trusted face near a task is worth when it's dangerous... */
  friend: 7000,
  /** ...and how much worse it is with someone we suspect around. */
  foe: 6000,
  /** Expected number of people closer to a sabotage before we leave it to them. */
  fixers: 1.6,
  /** ms before checking whether anybody did go. */
  leave: 11_000,
  /** Units out of the way that a look at vitals is worth. */
  peek: 500,
  /** Odds at which we get away from someone when nobody else is around. Any lower and it costs more work than it saves lives. */
  flee: 0.75,
  /** Odds at which something new is worth a meeting. */
  button: 0.75,
};

/** Odds of being an impostor at which we'd rather work somewhere else, and at which we don't count on someone at all. */
const WARY = 0.4;
const SCARED = 0.55;

/** How a smart bot gets around the ship as a crewmate (and as a ghost). */
export class SmartCrew extends BotBrain {
  declare mem: SmartMemory;
  /** The task list as we last saw it: comms being down doesn't make us forget it. */
  private list: TaskView[] = [];
  private planAt = 0;
  private haven: { x: number; y: number; key: string } | null = null;
  private check: { x: number; y: number; who: string; until: number } | null = null;
  private nextCheck = 0;
  private doorSeen = new Map<string, number>();

  override begin(selfId: string, settings: GameSettings, players: number): void {
    super.begin(selfId, settings, players);
    this.mover = new SmartMover(this.rng);
  }

  protected override onPhase(w: BotWorld, now: number): void {
    super.onPhase(w, now);
    this.haven = null;
    this.check = null;
    this.planAt = 0;
    this.atStart = null;
    this.peek = null;
    this.nextPeek = now + 20_000 + this.rng() * 15_000;
    this.nextCheck = now + 8000;
    this.doorSeen.clear();
  }

  // ---- reading the room ----

  protected living(id: string): boolean {
    return !this.w!.player(id)?.dead && !this.mem.dead.has(id);
  }

  /** How likely it is that someone is an impostor: with four people left and two impostors, anybody is a coin toss. */
  protected odds(id: string): number {
    const n = this.w!.others().filter((p) => !this.mem.dead.has(p.id)).length;
    const base = Math.min(0.9, this.impostorsLeft / Math.max(1, n));
    const sus = this.mem.susOf(id);
    return sus >= 0 ? base + ((1 - base) * sus) / 100 : base * Math.max(0, 1 + sus / 60);
  }

  /** 0 when everyone's alive, 1 when one more mistake loses it. */
  protected override danger(w: BotWorld): number {
    const total = w.pub!.players.length;
    const alive = w.others().filter((p) => !this.mem.dead.has(p.id)).length + 1;
    return Math.max(0, Math.min(1, ((total - alive) / total) * 2)) * (0.6 + 0.4 * this.me.social);
  }

  protected override look(w: BotWorld, now: number): void {
    super.look(w, now);
    this.readList(w);
    if (w.impostor || !w.alive) return;
    this.atStart ??= new Map(w.others().map((p) => [p.id, this.odds(p.id)]));
    const seen = w.visible(now);
    this.missing(w, seen, now);
    // Dead on vitals and we know about where they were: look there before calling everyone.
    for (const [id, at] of this.mem.vitals) {
      const l = this.mem.last.get(id);
      if (at !== now || !l || now - l.at > 60_000 || this.toRoom(w, l.room) > 800) continue;
      this.check = { x: l.x, y: l.y, who: id, until: now + 9000 };
    }
    // Something's wrong: that's the end of the breather.
    if (this.busyUntil > now + 250 && this.threat(w, seen)) this.busyUntil = now + 250;
  }

  /** About how far it is to a room from here. */
  private toRoom(w: BotWorld, room: string): number {
    const at = w.nav.middle(w.map.rooms.get(room)!);
    return w.walk(w.x, w.y, `mid:${room}`, at.x, at.y);
  }

  /** The one person here with us, if we'd rather not be alone with them. */
  private threat(w: BotWorld, seen: Seen[]): Seen | null {
    const close = seen.filter((s) => dist(s.x, s.y, w.x, w.y) < 300);
    if (close.length !== 1 || seen.some((s) => s !== close[0] && this.odds(s.id) < WARY)) return null;
    return this.odds(close[0].id) >= TUNE.flee ? close[0] : null;
  }

  /** Two people went off together and only one came back: worth a look. */
  private missing(w: BotWorld, seen: Seen[], now: number): void {
    if (now < this.nextCheck || this.check || w.pub!.sabotage) return;
    const danger = this.danger(w);
    for (const s of seen) {
      const sus = this.mem.susOf(s.id);
      if (sus < 8 && danger < 0.15) continue;
      for (const [id, at] of this.mem.pairs.get(s.id) ?? []) {
        const l = this.mem.last.get(id);
        if (!l || id === w.selfId || l.at !== at || now - at < 5000 || now - at > 30_000 || l.company > 1 || !this.living(id)) continue;
        const d = this.toRoom(w, l.room);
        if (dist(l.x, l.y, w.x, w.y) < 200 || d > 900 || dist(l.x, l.y, s.x, s.y) < 260) continue;
        this.nextCheck = now + 30_000;
        if (this.rng() < 0.35 + sus / 60) this.check = { x: l.x, y: l.y, who: id, until: now + 9000 };
        return;
      }
    }
  }

  // ---- crew ----

  /** Only once we can see the spot: being near it on the other side of a wall tells us nothing. */
  protected override bodyGone(w: BotWorld, body: SeenBody, now: number): boolean {
    return w.canSee(body.x, body.y, now) && !w.bodies(now).some((b) => b.id === body.id);
  }

  private readList(w: BotWorld): void {
    if (!w.priv!.commsDown) this.list = w.priv!.tasks;
  }

  protected override crewTick(w: BotWorld, now: number): void {
    this.readList(w);
    super.crewTick(w, now);
  }

  /** Polus: open a shut door only when it's in the way, and not in the same instant. */
  protected override openDoors(w: BotWorld): void {
    if (!w.map.def.manualDoors || !w.alive || w.priv!.venting) return;
    const now = w.snap!.time;
    for (const id of w.closedDoors) {
      const d = w.map.doors.get(id);
      if (!d || d.auto || segDist(w.x, w.y, d.seg) >= DOOR_USE_RANGE) {
        this.doorSeen.delete(id);
        continue;
      }
      const at = this.doorSeen.get(id);
      if (at === undefined) this.doorSeen.set(id, now + 150 + this.rng() * 500);
      else if (now >= at) this.send({ t: 'openDoor', doorId: id });
    }
  }

  // Sabotage

  /**
   * How many people will probably get to a panel before us: the ones we've just
   * seen, and for the rest how much of the map is closer to it than we are.
   */
  private ahead(w: BotWorld, st: StationDef, now: number): number {
    const mine = w.toStation(w.x, w.y, st.id);
    let n = 0;
    let level = 0;
    let unseen = 0;
    for (const p of w.others()) {
      if (!this.living(p.id)) continue;
      // Whoever broke it won't fix it.
      const honest = 1 - this.odds(p.id);
      const l = this.mem.last.get(p.id);
      if (l && now - l.at < 9000) {
        const d = w.toStation(l.x, l.y, st.id) - mine;
        if (d < -120) n += honest;
        else if (d < 120) level += honest;
      } else unseen += honest;
    }
    let closer = 0;
    for (const o of w.taskSpots) if (w.toStation(o.st.x, o.st.y, st.id) < mine) closer++;
    // All setting off from the same place (after a meeting): a few go, not the whole table.
    return n + level * this.jitter(`turn:${this.w!.pub!.sabotage?.startedAt}:${this.mem.roundAt}`) + (unseen * closer) / Math.max(1, w.taskSpots.length);
  }

  protected override respondTick(w: BotWorld, s: SabotageState, now: number): boolean {
    const each = s.kind === 'reactor' || s.kind === 'o2' || !!s.keypad;
    const done = s.kind === 'reactor' ? s.reactorHeld : s.panelsDone;
    const left = each ? s.stations.filter((id) => !done.includes(id)) : s.stations;
    if (!left.length) return false;
    const eta = (id: string) => (w.toStation(w.x, w.y, id) / w.speed) * 1000;
    if (this.response?.key !== s.startedAt) {
      this.response = { key: s.startedAt, joinAt: now + this.me.reaction + 200 + this.rng() * 1300, station: null, pickedAt: 0 };
      this.heldBack = 0;
    }
    const r = this.response;
    const near = left.map((id) => ({ id, ms: eta(id) })).sort((a, b) => a.ms - b.ms);
    // Running out of time: drop everything.
    const late = !!s.endsAt && near[0].ms + 7500 > s.endsAt - now;
    if (now < r.joinAt && !(late && r.pickedAt)) return false;
    if (!r.station || !left.includes(r.station) || (each && now - r.pickedAt > 2500)) {
      const was = r.station;
      r.pickedAt = now;
      r.station = null;
      const seen = w.visible(now);
      let best = Infinity;
      for (const { id, ms } of near) {
        const st = w.map.stations.get(id)!;
        const there = seen.some((o) => stationDistance(st, o.x, o.y) < USE_RANGE + 15 && dist(o.x, o.y, st.x, st.y) < dist(w.x, w.y, st.x, st.y));
        // Someone's already on it: take the other one.
        // Setting off together, some lean to one panel and some to the other.
        const cost = ms + (id === was ? -1000 : 0) + (each ? (there ? 6000 : 0) + this.jitter(`side:${s.startedAt}:${id}`) * 5000 : 0);
        // Leave it to others when enough of them are closer, and see how that goes.
        // Every time it turns out nobody did, we believe in it half as much.
        const enough = !late && id !== was && this.ahead(w, st, now) * 0.5 ** this.heldBack + (there ? 1 : 0) > TUNE.fixers + (w.priv!.commsDown ? 1 : 0) + this.jitter(`fix:${s.startedAt}`) * 0.5;
        if (!enough && cost < best) [best, r.station] = [cost, id];
      }
      if (!r.station) {
        this.heldBack++;
        // Give them time to get there and do it.
        r.joinAt = now + Math.max(TUNE.leave, near[0].ms + 7000) * (0.8 + this.rng() * 0.5);
        return false;
      }
    }
    const st = w.map.stations.get(r.station)!;
    this.idle = null;
    this.check = null;
    this.peek = null;
    if (this.go(w.stationGoal(st), now)) return true;
    if (w.reach(st) > USE_RANGE) return false;
    if (w.priv!.openStation !== st.id) this.open(st.id, { kind: 'fix', stationId: st.id, openedAt: now, nextAt: now + 700 + this.rng() * 1600 * this.me.pace, sent: false }, now);
    return true;
  }

  /** Times we've left the current sabotage to others. */
  private heldBack = 0;

  /** Two of us on one scanner and nobody on the other: one has to go over there. */
  protected override workTick(w: BotWorld, now: number): boolean {
    const p = this.work!;
    const s = w.pub!.sabotage;
    if (p.kind === 'fix' && s?.kind === 'reactor' && p.sent && w.priv!.openStation === p.stationId) {
      const st = w.map.stations.get(p.stationId)!;
      const empty = s.stations.find((id) => !s.reactorHeld.includes(id));
      if (!empty || !w.visible(now).some((o) => stationDistance(st, o.x, o.y) < USE_RANGE + 5)) p.nextAt = now + 900 + this.rng() * 3500;
      else if (now >= p.nextAt) {
        this.dropWork();
        this.response = { key: s.startedAt, joinAt: now, station: empty, pickedAt: now };
        return false;
      }
      return true;
    }
    return super.workTick(w, now);
  }

  // Emergency button

  /** Something new came up about someone, and it's not just a feeling. */
  protected override buttonTick(w: BotWorld, now: number): boolean {
    const btn = w.map.def.button;
    if (super.buttonTick(w, now)) return true;
    if (!btn || w.pub!.sabotage || w.priv!.emergencyLeft <= 0) return false;
    const eta = (w.walk(w.x, w.y, 'button', btn.x, btn.y) / w.speed) * 1000;
    if (now + eta < w.pub!.buttonReadyAt - 1500) return false;
    // Whatever we already knew at the last meeting has been talked about.
    if (!w.others().some((p) => this.living(p.id) && this.odds(p.id) >= TUNE.button && this.firsthand(p.id) && (this.atStart?.get(p.id) ?? 1) < TUNE.button - 0.15)) return false;
    if (this.go(pointGoal('button', btn.x, btn.y, BUTTON_RANGE, 'button'), now)) return true;
    if (dist(w.x, w.y, btn.x, btn.y) > BUTTON_RANGE) return false;
    this.send({ t: 'emergency' });
    return now < w.pub!.buttonReadyAt + 2000;
  }
  protected override distrusts(id: string): boolean {
    return this.odds(id) >= WARY && this.firsthand(id);
  }
  /** Something we saw ourselves speaks against them, not just what others say. */
  protected firsthand(_id: string): boolean {
    return true;
  }
  /** What we thought of everyone when the round began. */
  private atStart: Map<string, number> | null = null;

  // Staying alive

  /** Where the people we trust are, for when we'd rather not be here. */
  private refuge(w: BotWorld, from: { id: string; x: number; y: number }, now: number): { x: number; y: number; key: string } {
    const btn = w.map.def.button ?? w.map.def.spawn;
    let best = { x: btn.x, y: btn.y, key: 'button' };
    let cost = w.walk(w.x, w.y, 'button', btn.x, btn.y) + 300;
    for (const [id, l] of this.mem.last) {
      if (id === from.id || now - l.at > 15_000 || !this.living(id) || this.mem.susOf(id) >= 10) continue;
      const d = this.toRoom(w, l.room);
      // Not past the very person we're getting away from.
      if (dist(l.x, l.y, from.x, from.y) < dist(l.x, l.y, w.x, w.y) || d > cost) continue;
      [best, cost] = [{ x: l.x, y: l.y, key: '' }, d];
    }
    return best;
  }

  protected override fleeTick(w: BotWorld, now: number): boolean {
    const by = now >= this.fleeUntil ? this.threat(w, w.visible(now)) : null;
    if (by) {
      this.haven = this.refuge(w, by, now);
      this.fleeUntil = now + 4500;
      this.target = null;
      this.idle = null;
      this.check = null;
      this.peek = null;
    }
    const h = this.haven;
    if (h && now < this.fleeUntil) {
      if (this.go(pointGoal(`safe:${Math.round(h.x)}:${Math.round(h.y)}`, h.x, h.y, 120, h.key || undefined), now)) return true;
      // Made it. Catch our breath here for a moment.
      this.haven = null;
      this.fleeUntil = now + 2500;
      this.wait(now, 500, 1500);
      return true;
    }
    this.haven = null;
    return this.checkTick(now) || (!this.target && this.peekTick(w, now));
  }

  /** Go and see what became of someone. */
  private checkTick(now: number): boolean {
    const c = this.check;
    if (!c) return false;
    const l = this.mem.last.get(c.who);
    if (now < c.until && !(l && now - l.at < 1500) && this.go(pointGoal(`check:${c.who}`, c.x, c.y, 90), now)) return true;
    this.check = null;
    return false;
  }

  // Vitals

  /** Take a quick look at the vitals screen when it's close by. */
  private peekTick(w: BotWorld, now: number): boolean {
    const p = this.peek;
    if (!p) {
      if (now < this.nextPeek || w.pub!.sabotage) return false;
      this.nextPeek = now + 2500;
      const st = w.map.def.stations.find((s) => s.kind === 'vitals');
      if (!st || w.toStation(w.x, w.y, st.id) > TUNE.peek * (0.6 + this.me.watcher)) return false;
      this.peek = { st, until: 0 };
      return true;
    }
    if (!p.until) {
      if (this.go(w.stationGoal(p.st), now)) return true;
      if (w.reach(p.st) <= USE_RANGE) this.send({ t: 'console', kind: 'vitals', open: true });
      p.until = now + 1100 + this.rng() * 1500;
      return true;
    }
    if (now < p.until) return true;
    if (w.priv!.console) this.send({ t: 'console', kind: w.priv!.console, open: false });
    this.peek = null;
    this.nextPeek = now + 25_000 + this.rng() * 20_000;
    return false;
  }
  private peek: { st: StationDef; until: number } | null = null;
  private nextPeek = 0;

  // Nothing left to do

  /** Someone it makes sense to walk with: they still have work to do, and more eyes keep them safe. */
  private company(w: BotWorld, now: number): string | null {
    let best: string | null = null;
    let bestCost = Infinity;
    for (const [id, l] of this.mem.last) {
      if (now - l.at > 3500 || !this.living(id) || id === this.left) continue;
      const sus = this.mem.susOf(id);
      if (sus > 12) continue;
      // Three's enough: don't trail around in one big clump.
      const crowd = this.mem.last.get(id)!.company;
      const cost = dist(w.x, w.y, l.x, l.y) + sus * 10 + Math.max(0, crowd - 1) * 300;
      if (crowd < 4 && cost < bestCost) [best, bestCost] = [id, cost];
    }
    return best;
  }
  /** Who we just stopped following. */
  private left: string | null = null;

  protected override idleTick(w: BotWorld, now: number): void {
    const i = this.idle;
    if (i?.follow && w.alive && now < i.until && now - i.stoodSince > 3000) {
      const l = this.mem.last.get(i.follow);
      // They're at a panel: keep them company until they move on.
      if (l && now - l.at < 1500 && w.spotAt(l.x, l.y)) i.stoodSince = now - 3000;
    }
    super.idleTick(w, now);
    if (i?.follow && !this.idle) this.left = i.follow;
  }

  protected override pickIdle(w: BotWorld, now: number): NonNullable<BotBrain['idle']> {
    const danger = this.danger(w);
    if (w.alive) {
      const pal = this.rng() < 0.35 + danger ? this.company(w, now) : null;
      if (pal) {
        const l = this.mem.last.get(pal)!;
        return { goal: pointGoal('follow', l.x, l.y, 105), until: now + 14_000 + this.rng() * 22_000, follow: pal, console: null, stoodSince: now };
      }
      // Nobody around: go where people were last seen.
      const seen = [...this.mem.last].filter(([id, l]) => now - l.at < 45_000 && now - l.at > 3500 && this.living(id) && this.odds(id) < WARY && dist(l.x, l.y, w.x, w.y) > 250);
      if (seen.length && this.rng() < 0.3 + danger * 0.6) {
        const [id, l] = seen.sort(([, a], [, b]) => dist(w.x, w.y, a.x, a.y) - dist(w.x, w.y, b.x, b.y))[0];
        return { goal: pointGoal(`join:${id}:${Math.floor(now)}`, l.x, l.y, 90), until: now + 15_000, follow: null, console: null, stoodSince: now };
      }
    }
    return super.pickIdle(w, now);
  }

  // Tasks

  /** How many ms of walking we'd put up with to not go to a task first (negative: good company there). */
  private bias(w: BotWorld, t: TaskView, st: StationDef, danger: number, now: number): number {
    let ms = this.jitter(t.id) * 1500;
    if (!w.alive) return ms;
    let friends = 0;
    for (const [id, l] of this.mem.last) {
      if (now - l.at > 20_000 || !this.living(id) || dist(l.x, l.y, st.x, st.y) > 420) continue;
      const odds = this.odds(id);
      if (odds >= WARY) ms += TUNE.foe * (odds >= SCARED ? 2 : 1) * (l.company ? 0.5 : 1);
      else friends++;
    }
    if (friends) ms -= TUNE.friend * danger;
    return ms;
  }

  protected override taskTick(w: BotWorld, now: number): boolean {
    const todo = this.list.filter((t) => !t.done && (this.skip.get(t.stationId) ?? 0) < now && w.map.stations.has(t.stationId));
    if (!todo.length) return false;
    let t = todo.find((x) => x.stationId === this.target);
    if (!t) {
      if (now < this.planAt) return false;
      const danger = this.danger(w);
      const next = nextTask(w, todo, now, (x, st) => this.bias(w, x, st, danger, now));
      const walkMs = next ? (walkTo(w, w.x, w.y, w.map.stations.get(next.task.stationId)!) / w.speed) * 1000 : 0;
      if (!next || next.startAt - now > walkMs + 4000) {
        // Only waiting left to do: spend it on something else.
        this.planAt = now + 1500;
        return false;
      }
      t = next.task;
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
    // Comms are down or it isn't ready yet: the panel won't open. Hang around for it.
    if (w.priv!.commsDown || !taskReady(t, now)) return true;
    const min = TASK_DEFS[t.type].minMs[t.step] ?? 0;
    const extra = w.alive ? 1800 + this.rng() * 4200 : 1600 + this.rng() * 3400;
    this.open(st.id, { kind: 'task', stationId: st.id, openedAt: now, doneAt: now + min + extra * this.me.pace }, now);
    return true;
  }

  /** A ghost has nobody to look out for. */
  override wait(now: number, lo: number, hi: number): void {
    if (this.w?.ready && !this.w.alive && !this.w.impostor) super.wait(now, lo * 0.4, hi * 0.4);
    else super.wait(now, lo, hi);
  }
}
